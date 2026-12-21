/**
 * How much the track bends (1 = on screen). In a headset the track is scaled down, so the same
 * bend would be too small: the stage sets another value there. One object shared by all the
 * materials of the tracks, so a change reaches them at once.
 */
export const bendScale = { value: 1 };
