"use client";

import { useEffect, useRef } from "react";

export interface BarDataPoint {
  label: string;
  value: number;
}

export interface LineDataPoint {
  label: string;
  value: number | null;
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function thinLabels(count: number, chartWidth: number, spacing: number): number {
  const maxLabels = Math.max(2, Math.floor(chartWidth / spacing));
  return Math.max(1, Math.ceil(count / maxLabels));
}

function setupCanvas(
  canvas: HTMLCanvasElement,
  height: number,
): { ctx: CanvasRenderingContext2D; width: number } | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.parentElement?.clientWidth || 600;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width };
}

export function ChartBar({
  data,
  height = 280,
  ariaLabel = "Bar chart",
}: {
  data: BarDataPoint[];
  height?: number;
  ariaLabel?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const setup = setupCanvas(canvas, height);
    if (!setup) return;
    const { ctx, width } = setup;

    const padding = { top: 20, right: 12, bottom: 40, left: 50 };
    const chartWidth = Math.max(1, width - padding.left - padding.right);
    const chartHeight = Math.max(1, height - padding.top - padding.bottom);
    const axis = cssVar("--chart-axis", "#44515f");
    const ink = cssVar("--ink", "#0f1d2b");
    const sea = cssVar("--sea", "#1d4e73");
    const seaBg = cssVar("--sea-bg", "#e5eef5");
    const maxValue = Math.max(...data.map((d) => d.value), 1);
    const slot = chartWidth / data.length;
    const barWidth = Math.max(2, slot - 4);
    const labelStep = thinLabels(data.length, chartWidth, 48);

    ctx.font = `11px ${cssVar("--sans", "sans-serif")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    data.forEach((d, i) => {
      const x = padding.left + i * slot + slot / 2;
      const barHeight = (d.value / maxValue) * chartHeight;
      const y = padding.top + chartHeight - barHeight;
      const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
      gradient.addColorStop(0, sea);
      gradient.addColorStop(1, seaBg);
      ctx.fillStyle = gradient;
      ctx.fillRect(x - barWidth / 2, y, barWidth, barHeight);

      if (d.value > 0) {
        ctx.fillStyle = ink;
        ctx.fillText(d.value.toString(), x, y - 16);
      }

      if (i % labelStep === 0 || i === data.length - 1) {
        ctx.fillStyle = axis;
        ctx.fillText(d.label, x, padding.top + chartHeight + 8);
      }
    });

    ctx.strokeStyle = axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top);
    ctx.lineTo(padding.left, padding.top + chartHeight);
    ctx.lineTo(padding.left + chartWidth, padding.top + chartHeight);
    ctx.stroke();
  }, [data, height]);

  return <canvas ref={canvasRef} role="img" aria-label={ariaLabel} />;
}

export function ChartPie({
  data,
  height = 280,
  ariaLabel = "Pie chart",
}: {
  data: { label: string; value: number; color: string }[];
  height?: number;
  ariaLabel?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const total = data.reduce((sum, d) => sum + d.value, 0);
    if (total <= 0) return;
    const setup = setupCanvas(canvas, height);
    if (!setup) return;
    const { ctx, width } = setup;

    const radius = Math.min(width, height) / 2 - 40;
    const centerX = width / 2;
    const centerY = height / 2;
    let startAngle = -Math.PI / 2;

    ctx.font = `12px ${cssVar("--sans", "sans-serif")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    data.forEach((d) => {
      const sliceAngle = (d.value / total) * 2 * Math.PI;
      const endAngle = startAngle + sliceAngle;

      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = d.color;
      ctx.fill();

      const midAngle = startAngle + sliceAngle / 2;
      const labelX = centerX + Math.cos(midAngle) * (radius * 0.7);
      const labelY = centerY + Math.sin(midAngle) * (radius * 0.7);
      const percent = ((d.value / total) * 100).toFixed(1);
      ctx.fillStyle = "#fff";
      ctx.fillText(`${d.label} ${percent}%`, labelX, labelY);

      startAngle = endAngle;
    });

    const legendY = centerY + radius + 20;
    const legendX = centerX - data.length * 60;
    ctx.font = `11px ${cssVar("--sans", "sans-serif")}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";

    data.forEach((d, i) => {
      const x = legendX + i * 120;
      ctx.fillStyle = d.color;
      ctx.fillRect(x, legendY - 6, 12, 12);
      ctx.fillStyle = cssVar("--ink-2", "#44515f");
      ctx.fillText(`${d.label} (${d.value})`, x + 18, legendY);
    });
  }, [data, height]);

  return <canvas ref={canvasRef} role="img" aria-label={ariaLabel} />;
}

export function ChartLine({
  data,
  height = 240,
  max = 10_000,
  ariaLabel = "Line chart",
}: {
  data: LineDataPoint[];
  height?: number;
  max?: number;
  ariaLabel?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const setup = setupCanvas(canvas, height);
    if (!setup) return;
    const { ctx, width } = setup;

    const padding = { top: 20, right: 16, bottom: 40, left: 50 };
    const chartWidth = Math.max(1, width - padding.left - padding.right);
    const chartHeight = Math.max(1, height - padding.top - padding.bottom);
    const axis = cssVar("--chart-axis", "#44515f");
    const grid = cssVar("--chart-grid", "#8c877d");
    const line = cssVar("--chart-line", "#1d4e73");
    const point = cssVar("--chart-point", "#1d4e73");
    const safeMax = max > 0 ? max : 1;
    const yOf = (value: number) =>
      padding.top + chartHeight - (Math.min(Math.max(value, 0), safeMax) / safeMax) * chartHeight;
    const xOf = (index: number) =>
      data.length === 1
        ? padding.left + chartWidth / 2
        : padding.left + (index / (data.length - 1)) * chartWidth;

    ctx.font = `11px ${cssVar("--sans", "sans-serif")}`;
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i += 1) {
      const ratio = i / 4;
      const y = padding.top + chartHeight - ratio * chartHeight;
      ctx.strokeStyle = grid;
      ctx.globalAlpha = i === 0 ? 1 : 0.35;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(padding.left + chartWidth, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = axis;
      ctx.textAlign = "right";
      ctx.fillText(`${Math.round(ratio * 100)}%`, padding.left - 8, y);
    }

    const labelStep = thinLabels(data.length, chartWidth, 70);
    ctx.fillStyle = axis;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    data.forEach((d, i) => {
      if (i % labelStep !== 0 && i !== data.length - 1) return;
      ctx.fillText(d.label, xOf(i), padding.top + chartHeight + 8);
    });

    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    data.forEach((d, i) => {
      if (d.value === null) {
        started = false;
        return;
      }
      const x = xOf(i);
      const y = yOf(d.value);
      if (started) ctx.lineTo(x, y);
      else {
        ctx.moveTo(x, y);
        started = true;
      }
    });
    ctx.stroke();

    ctx.fillStyle = point;
    data.forEach((d, i) => {
      if (d.value === null) return;
      ctx.beginPath();
      ctx.arc(xOf(i), yOf(d.value), 3, 0, Math.PI * 2);
      ctx.fill();
    });
  }, [data, height, max]);

  return <canvas ref={canvasRef} role="img" aria-label={ariaLabel} />;
}
