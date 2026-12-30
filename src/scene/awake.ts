// Drawing costs battery, so the desk only draws while something moves: the music, a step, a hand on the page, or the short
// settling after any of those. The rest of the time the last picture simply stays.
import { transport } from '../audio/transport';

const SETTLE = 1600; // ms: the camera's turn and the hand's easing are over by then
let until = performance.now() + 4000;
let shown = true;

/** Something changed: keep drawing until it has settled. */
export function wake(ms = SETTLE) {
  until = Math.max(until, performance.now() + ms);
}
/** Scrolled out of sight, nothing needs drawing. */
export function setShown(on: boolean) {
  if (on && !shown) wake();
  shown = on;
}
export const awake = () => shown && (transport.moving || performance.now() < until);
transport.subscribe(() => wake());
