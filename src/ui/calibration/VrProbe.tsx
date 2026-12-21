/** Checks VR (M24a): is WebXR here, is a headset there, and a 20 s VR scene. See `vr/probe.ts`. */
import { tr } from '../../core/i18n';
import { runVrProbe, vrSupport, type VrSupport } from '../../vr/probe';
import { useHeadset } from '../../vr/headset';
import { useEffect, useRef, useState } from 'preact/hooks';

export function VrProbe() {
  const [support, setSupport] = useState<VrSupport | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const vr = useHeadset();
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void vrSupport().then(setSupport);
  }, []);

  const start = async () => {
    if (!canvas.current) return;
    setBusy(true);
    setStatus(tr('calibration.vrRunning'));
    try {
      await runVrProbe(canvas.current);
      setStatus(tr('calibration.vrDone'));
    } catch (e) {
      setStatus(tr('calibration.vrError', { error: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const text =
    support === null
      ? ''
      : support.kind === 'none'
        ? tr('calibration.vrNone')
        : support.kind === 'no-headset'
          ? tr('calibration.vrNoHeadset')
          : tr('calibration.vrReady');

  return (
    <section class="vr-probe">
      <h3>{tr('calibration.vrTitle')}</h3>
      <p class="muted">{text}</p>
      <button disabled={busy || vr || support?.kind !== 'ready'} onClick={() => void start()}>
        {tr('calibration.vrStart')}
      </button>
      {status && <p class="muted">{status}</p>}
      {/* The session draws on its own canvas inside the headset. */}
      <canvas ref={canvas} hidden />
    </section>
  );
}
