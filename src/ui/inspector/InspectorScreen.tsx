import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ControllerProfile } from '../../core/controller/profile';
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
  const name = [d.manufacturer, d.product].filter(Boolean).join(' ') || 'Dispositivo senza nome';
  return `${name} — VID 0x${hex(d.vendorId, 4)} PID 0x${hex(d.productId, 4)}`;
}

function matchesProfile(d: HidDeviceInfo, p: ControllerProfile | null): boolean {
  return !!p && d.vendorId === p.device.vendorId && d.productId === p.device.productId;
}

export function InspectorScreen() {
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
        setMessage(`Impossibile aprire il dispositivo: ${String(e)}`);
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
        setMessage(`Profilo controller non valido: ${String(e)}. Rifai la procedura guidata.`);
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
        setMessage(
          'Nessun profilo controller salvato: collega il dongle, selezionalo qui sotto, aprilo e poi segui la procedura guidata.',
        );
      }
    })();
    // Leaving the inspector: the app reconnects the profile's device by itself.
    return () => void getController().endManual();
  }, [refresh, open]);

  const visible = showAll ? devices : devices.filter((d) => isGameController(d));

  return (
    <div class="inspector">
      <nav class="tabs">
        <button class={tab === 'device' ? 'active' : ''} onClick={() => setTab('device')}>
          1 · Dispositivo
        </button>
        <button class={tab === 'wizard' ? 'active' : ''} onClick={() => setTab('wizard')}>
          2 · Procedura guidata
        </button>
        <button class={tab === 'live' ? 'active' : ''} onClick={() => setTab('live')}>
          3 · Eventi decodificati
        </button>
        <button class={tab === 'capture' ? 'active' : ''} onClick={() => setTab('capture')}>
          4 · Log diagnostico
        </button>
        <span class="status">
          {openedPath ? (
            <>
              <span class="led on" /> {selected ? deviceLabel(selected) : ''} ·{' '}
              {session.reportsPerSec} report/s
            </>
          ) : (
            <>
              <span class="led" /> nessun dispositivo aperto
            </>
          )}
        </span>
      </nav>

      {message && <p class="notice">{message}</p>}
      {session.error && <p class="error">{session.error}</p>}

      {tab === 'device' && (
        <section>
          <div class="actions">
            <button onClick={() => void refresh()}>Aggiorna elenco</button>
            <label class="check">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.currentTarget.checked)}
              />{' '}
              Mostra tutti i dispositivi HID (non solo i controller di gioco)
            </label>
            {openedPath && <button onClick={() => void close()}>Chiudi dispositivo</button>}
          </div>
          {visible.length === 0 && (
            <p class="muted">
              Nessun controller di gioco trovato. Controlla che il dongle sia collegato, premi
              «Aggiorna elenco» oppure spunta «Mostra tutti».
            </p>
          )}
          <ul class="devices">
            {visible.map((d) => (
              <li key={d.path} class={d.path === openedPath ? 'opened' : ''}>
                <div>
                  <b>{deviceLabel(d)}</b>
                  {matchesProfile(d, profile) && <span class="tag">profilo salvato</span>}
                  <div class="muted small">
                    usage page 0x{hex(d.usagePage, 4)} · usage 0x{hex(d.usage, 4)} · interfaccia{' '}
                    {d.interfaceNumber}
                  </div>
                </div>
                <button class={d.path === openedPath ? '' : 'primary'} onClick={() => void open(d)}>
                  {d.path === openedPath ? 'Riapri' : 'Apri'}
                </button>
              </li>
            ))}
          </ul>
          {openedPath && (
            <>
              <h3>Report grezzo in tempo reale</h3>
              <HexView session={session} />
              <p class="muted small">
                Report al secondo: {session.reportsPerSec} (di cui cambiati: {session.changedPerSec}
                )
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
              <h4>Report grezzo</h4>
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
              <h4>Report grezzo</h4>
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
            <p class="notice">Apri un dispositivo nella scheda «Dispositivo».</p>
          )}
        </section>
      )}
    </div>
  );
}
