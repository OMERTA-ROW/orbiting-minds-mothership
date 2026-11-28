import { useEffect, useRef } from "react";
export default function ProceduralStarFallback({ calm = false }: { calm?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let raf = 0,
      t = 0;
    const stars = Array.from({ length: 180 }, (_, i) => ({
      x: ((i * 73) % 997) / 997,
      y: ((i * 193) % 991) / 991,
      z: 0.25 + ((i * 47) % 100) / 100,
    }));
    const draw = () => {
      const dpr = Math.min(devicePixelRatio || 1, 1.5),
        w = c.clientWidth,
        h = c.clientHeight;
      c.width = w * dpr;
      c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "hsl(225 45% 2%)";
      ctx.fillRect(0, 0, w, h);
      for (const s of stars) {
        const y = ((s.y + (calm ? 0 : t * s.z * 0.00003)) % 1) * h;
        ctx.fillStyle = `hsla(${205 + s.z * 55} 85% 88% / ${0.25 + s.z * 0.7})`;
        ctx.fillRect(s.x * w, y, Math.max(1, s.z * 1.7), Math.max(1, s.z * 1.7));
      }
      if (!calm) {
        t++;
        raf = requestAnimationFrame(draw);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [calm]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden />;
}
