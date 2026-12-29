import { useMemo, type ComponentProps } from 'react';
import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';

/** drei's Html with a parent that never changes. By default it moves to another parent once the canvas has connected its
 * events, and rebuilds every label's React root on the element the old root is still leaving, which throws. */
export function Label(props: ComponentProps<typeof Html>) {
  const canvas = useThree((s) => s.gl.domElement);
  const portal = useMemo(() => ({ current: canvas.parentElement! }), [canvas]);
  return <Html portal={portal} {...props} />;
}
