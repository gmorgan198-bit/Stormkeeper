/** A short tick under the finger, where the device has one. */
export const buzz = Object.assign((ms: number) => { if (buzz.on) try { navigator.vibrate?.(ms); } catch { /* not allowed */ } }, { on: true });
