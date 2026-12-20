/**
 * "Partita: grafica e HUD" in the settings (M10): what the HUD shows and where, its size,
 * effects, lane colours, camera, note size, feedback sounds.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import {
  CAMERA_LABEL,
  CAMERA_VIEWS,
  DEFAULT_HUD,
  EFFECTS_LABEL,
  HUD_EFFECTS,
  HUD_SCALE_RANGE,
  HUD_SHOW_LABEL,
  LANE_PALETTES,
  NOTE_SIZE_RANGE,
  PALETTE_COLORS,
  PALETTE_LABEL,
  type CameraView,
  type HudEffects,
  type HudSettings,
  type HudShow,
  type LanePalette,
} from '../../core/game/hudSettings';
import type { GameSettings } from '../../core/game/settings';

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export function HudSection({
  settings,
  onSettings,
}: {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
}) {
  const hud = settings.hud;
  const set = (patch: Partial<HudSettings>) => onSettings({ hud: { ...hud, ...patch } });
  const setShow = (key: keyof HudShow, on: boolean) => set({ show: { ...hud.show, [key]: on } });

  return (
    <section>
      <h3>{tr('settings.gameGraphicsAndHud')}</h3>
      <div class="settings-grid">
        <label>
          {tr('settings.laneColours')}
          <select
            value={hud.laneColors}
            onChange={(e) => set({ laneColors: e.currentTarget.value as LanePalette })}
          >
            {LANE_PALETTES.map((p) => (
              <option key={p} value={p}>
                {PALETTE_LABEL[p]}
              </option>
            ))}
          </select>
          <span class="swatches">
            {PALETTE_COLORS[hud.laneColors].map((c) => (
              <i key={c} style={{ background: hex(c) }} />
            ))}
          </span>
        </label>
        <label>
          {tr('settings.trackCamera')}
          <select
            value={hud.camera}
            onChange={(e) => set({ camera: e.currentTarget.value as CameraView })}
          >
            {CAMERA_VIEWS.map((c) => (
              <option key={c} value={c}>
                {CAMERA_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('settings.effectsSparksLightsBackground')}
          <select
            value={hud.effects}
            onChange={(e) => set({ effects: e.currentTarget.value as HudEffects })}
          >
            {HUD_EFFECTS.map((x) => (
              <option key={x} value={x}>
                {EFFECTS_LABEL[x]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {rich('settings.noteSize', { noteSize: Math.round(hud.noteSize * 100) })}
          <input
            type="range"
            min={NOTE_SIZE_RANGE.min}
            max={NOTE_SIZE_RANGE.max}
            step={NOTE_SIZE_RANGE.step}
            value={hud.noteSize}
            onInput={(e) => set({ noteSize: Number(e.currentTarget.value) })}
          />
        </label>
        <label>
          {rich('settings.hudSize', { scale: Math.round(hud.scale * 100) })}
          <input
            type="range"
            min={HUD_SCALE_RANGE.min}
            max={HUD_SCALE_RANGE.max}
            step={HUD_SCALE_RANGE.step}
            value={hud.scale}
            onInput={(e) => set({ scale: Number(e.currentTarget.value) })}
          />
        </label>
        <label>
          {tr('settings.scoreAndMultiplier')}
          <select
            value={hud.side}
            onChange={(e) => set({ side: e.currentTarget.value as HudSettings['side'] })}
          >
            <option value="right">{tr('settings.onTheRightEuphoriaOnThe')}</option>
            <option value="left">{tr('settings.onTheLeftEuphoriaOnThe')}</option>
          </select>
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={hud.banners}
            onChange={(e) => set({ banners: e.currentTarget.checked })}
          />
          {tr('settings.messagesForCombosEuphoriaAnd')}
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={hud.feedbackSounds}
            onChange={(e) => set({ feedbackSounds: e.currentTarget.checked })}
          />
          {tr('settings.soundWhenAComboOf10')}
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={hud.video}
            disabled={hud.effects === 'off'}
            onChange={(e) => set({ video: e.currentTarget.checked })}
          />
          {tr('settings.mapVideoOnTheScreen')}
        </label>
      </div>
      <p class="muted small">{tr('settings.shownWhileYouPlay')}</p>
      <div class="hud-show">
        {(Object.keys(HUD_SHOW_LABEL) as (keyof HudShow)[]).map((k) => (
          <label class="check" key={k}>
            <input
              type="checkbox"
              checked={hud.show[k]}
              onChange={(e) => setShow(k, e.currentTarget.checked)}
            />
            {HUD_SHOW_LABEL[k]}
          </label>
        ))}
      </div>
      <button class="small" onClick={() => onSettings({ hud: DEFAULT_HUD })}>
        {tr('settings.restoreDefaultGraphicsAndHud')}
      </button>
    </section>
  );
}
