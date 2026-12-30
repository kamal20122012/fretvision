// How fast it plays: a number on a line, like the ones on the strings. Slide it, or tap a mark.
import { transport } from '../audio/transport';
import { useTransport } from '../store';

const MIN = 25;
const MAX = 150;
const MARKS: [number, string][] = [[25, 'Slow'], [50, 'Half'], [100, 'Full speed'], [150, 'Fast']];
const at = (v: number) => (v - MIN) / (MAX - MIN);

export function Speed() {
  const v = Math.round(useTransport().speed * 100);
  return (
    <div className="pace" style={{ ['--at' as string]: at(v) }}>
      <div className="pace-line" aria-hidden>
        {[25, 50, 75, 100, 125, 150].map((m) => (
          <i key={m} className={m === 100 ? 'full' : ''} style={{ ['--at' as string]: at(m) }} />
        ))}
        <b>{v}</b>
      </div>
      <div className="pace-names" aria-hidden>
        {MARKS.map(([m, name]) => (
          <span key={m} className={m === v ? 'on' : ''} style={{ ['--at' as string]: at(m) }}>
            {name}
          </span>
        ))}
      </div>
      <input
        type="range"
        min={MIN}
        max={MAX}
        step={5}
        value={v}
        aria-label="Speed"
        aria-valuetext={`${v}% of full speed`}
        title="Speed, in % of the written tempo (− and +)"
        onChange={(e) => transport.setSpeed(Number(e.target.value) / 100)}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
    </div>
  );
}
