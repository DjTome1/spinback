import { tr } from '../../core/i18n';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ControllerProfile } from '../../core/controller/profile';
import { useSuspendMenuNav } from '../menuNav';
import { getController } from '../../input/controller';
import {
  hex,
  isGameController,
  listDevices,
  loadProfile,
  type HidDeviceInfo,
} from '../../input/hidBridge';
import { HidSession } from '../../input/hidSession';
import { useFrameTick } from '../useFrameTick';
import { HexView } from './HexView';
import { LiveView } from './LiveView';
import { MappingWizard } from './MappingWizard';
import { CaptureLog } from './CaptureLog';

type Tab = 'device' | 'wizard' | 'live' | 'capture';

function deviceLabel(d: HidDeviceInfo): string {
  const name =
    [d.manufacturer, d.product].filter(Boolean).join(' ') || tr('inspector.unnamedDevice');
  return `${name} — VID 0x${hex(d.vendorId, 4)} PID 0x${hex(d.productId, 4)}`;
}

function matchesProfile(d: HidDeviceInfo, p: ControllerProfile | null): boolean {
  return !!p && d.vendorId === p.device.vendorId && d.productId === p.device.productId;
}

/** The buttons are being tested here, so only a long press leaves. */
const HOLD_TO_LEAVE_MS = 1500;

export function InspectorScreen({ onExit }: { onExit: () => void }) {
  useSuspendMenuNav(true);
  useEffect(() => {
    let timer = 0;
    const off = getController().subscribe((m) => {
      if ((m.type === 'buttonDown' || m.type === 'buttonUp') && m.button === 'select') {
        window.clearTimeout(timer);
        if (m.type === 'buttonDown') timer = window.setTimeout(onExit, HOLD_TO_LEAVE_MS);
      }
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, []);
  const session = useMemo(() => new HidSession(), []);
  const [devices, setDevices] = useState<HidDeviceInfo[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<HidDeviceInfo | null>(null);
  const [openedPath, setOpenedPath] = useState<string | null>(null);
  const [profile, setProfile] = useState<ControllerProfile | null>(null);
  const [tab, setTab] = useState<Tab>('device');
  const [message, setMessage] = useState<string | null>(null);
  useFrameTick(openedPath !== null);

  const refresh = useCallback(async () => {
    try {
      const list = await listDevices();
      list.sort((a, b) => Number(isGameController(b)) - Number(isGameController(a)));
      setDevices(list);
      return list;
    } catch (e) {
      setMessage(String(e));
      return [];
    }
  }, []);

  const open = useCallback(
    async (d: HidDeviceInfo) => {
      session.reset();
      try {
        const res = await getController().openManual(d.path, session.handle);
        session.open = true;
        session.decoding = res.decoding;
        setSelected(d);
        setOpenedPath(d.path);
        setMessage(null);
      } catch (e) {
        session.open = false;
        setOpenedPath(null);
        setMessage(tr('inspector.cannotOpenTheDevice', { error: String(e) }));
      }
    },
    [session],
  );

  const close = useCallback(async () => {
    await getController().closeManual();
    session.open = false;
    setOpenedPath(null);
  }, [session]);

  // Startup: load the profile; if one exists, auto-open the matching device, else go to the wizard.
  useEffect(() => {
    void (async () => {
      let p: ControllerProfile | null = null;
      try {
        p = await loadProfile();
      } catch (e) {
        setMessage(tr('inspector.invalidControllerProfileDoThe', { error: String(e) }));
      }
      setProfile(p);
      const list = await refresh();
      const match =
        list.find(
          (d) =>
            matchesProfile(d, p) &&
            d.usagePage === p?.device.usagePage &&
            d.usage === p?.device.usage,
        ) ?? list.find((d) => matchesProfile(d, p));
      if (match) {
        await open(match);
        setTab('live');
      } else if (!p) {
        setMessage(tr('inspector.noControllerProfileSavedPlugIn'));
      }
    })();
    // Leaving the inspector: the app reconnects the profile's device by itself.
    return () => void getController().endManual();
  }, [refresh, open]);

  const visible = showAll ? devices : devices.filter((d) => isGameController(d));

  return (
    <div class="inspector">
      <p class="muted small">{tr('inspector.useMouseAndKeyboardHere')}</p>
      <nav class="tabs">
        <button class={tab === 'device' ? 'active' : ''} onClick={() => setTab('device')}>
          {tr('inspector.1Device')}
        </button>
        <button class={tab === 'wizard' ? 'active' : ''} onClick={() => setTab('wizard')}>
          {tr('inspector.2GuidedSetup')}
        </button>
        <button class={tab === 'live' ? 'active' : ''} onClick={() => setTab('live')}>
          {tr('inspector.3DecodedEvents')}
        </button>
        <button class={tab === 'capture' ? 'active' : ''} onClick={() => setTab('capture')}>
          {tr('inspector.4DiagnosticLog')}
        </button>
        <span class="status">
          {openedPath ? (
            <>
              <span class="led on" />{' '}
              {tr('inspector.reportsS', {
                device: selected ? deviceLabel(selected) : '',
                reportsPerSec: session.reportsPerSec,
              })}
            </>
          ) : (
            <>
              <span class="led" /> {tr('inspector.noDeviceOpen')}
            </>
          )}
        </span>
      </nav>

      {message && <p class="notice">{message}</p>}
      {session.error && <p class="error">{session.error}</p>}

      {tab === 'device' && (
        <section>
          <div class="actions">
            <button onClick={() => void refresh()}>{tr('inspector.refreshList')}</button>
            <label class="check">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.currentTarget.checked)}
              />{' '}
              {tr('inspector.showEveryHidDeviceNotJust')}
            </label>
            {openedPath && (
              <button onClick={() => void close()}>{tr('inspector.closeDevice')}</button>
            )}
          </div>
          {visible.length === 0 && (
            <p class="muted">{tr('inspector.noGameControllerFoundCheckThat')}</p>
          )}
          <ul class="devices">
            {visible.map((d) => (
              <li key={d.path} class={d.path === openedPath ? 'opened' : ''}>
                <div>
                  <b>{deviceLabel(d)}</b>
                  {matchesProfile(d, profile) && (
                    <span class="tag">{tr('inspector.profileSaved')}</span>
                  )}
                  <div class="muted small">
                    {tr('inspector.usagePage0xUsage0xInterface', {
                      usagePage: hex(d.usagePage, 4),
                      usage: hex(d.usage, 4),
                      interfaceNumber: d.interfaceNumber,
                    })}
                  </div>
                </div>
                <button class={d.path === openedPath ? '' : 'primary'} onClick={() => void open(d)}>
                  {d.path === openedPath ? tr('inspector.reopen') : tr('inspector.open')}
                </button>
              </li>
            ))}
          </ul>
          {openedPath && (
            <>
              <h3>{tr('inspector.rawReportLive')}</h3>
              <HexView session={session} />
              <p class="muted small">
                {tr('inspector.reportsPerSecondChanged', {
                  reportsPerSec: session.reportsPerSec,
                  changedPerSec: session.changedPerSec,
                })}
              </p>
            </>
          )}
        </section>
      )}

      {tab === 'wizard' && (
        <section class="split">
          <MappingWizard
            session={session}
            device={selected}
            onSaved={(_, p) => {
              setProfile(p);
              getController().setProfile(p);
              session.decoding = true;
              setTab('live');
            }}
          />
          {openedPath && (
            <aside>
              <h4>{tr('inspector.rawReport')}</h4>
              <HexView session={session} />
            </aside>
          )}
        </section>
      )}

      {tab === 'capture' && (
        <section class="split">
          <CaptureLog session={session} device={selected} />
          {openedPath && (
            <aside>
              <h4>{tr('inspector.rawReport')}</h4>
              <HexView session={session} />
            </aside>
          )}
        </section>
      )}

      {tab === 'live' && (
        <section>
          {openedPath ? (
            <LiveView session={session} />
          ) : (
            <p class="notice">{tr('inspector.openADeviceInTheDevice')}</p>
          )}
        </section>
      )}
    </div>
  );
}
