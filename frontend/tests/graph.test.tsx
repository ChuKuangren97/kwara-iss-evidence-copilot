import {fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe, expect, it, vi} from 'vitest';
import {EvidenceGraph, fitView, resetView, zoomAt, ZOOM, type GraphEdge, type GraphNode} from '../src/features/investigations/EvidenceGraph';

const node = (id: string, kind: GraphNode['kind'], x: number, y: number): GraphNode =>
  ({id, kind, css: kind === 'investigation' ? 'facility' : 'record', label: `${id} label`, sub: `${id} sub`, detail: `${id} detail`, x, y, w: 150, h: 40});
const graph = (rows: number) => {
  const nodes = [node('inv', 'investigation', 12, 200), ...Array.from({length: rows}, (_, i) => node(`doc${i}`, 'record', 158, 20 + i * 50))];
  const edges: GraphEdge[] = nodes.slice(1).map(n => ({from: 'inv', to: n.id, type: 'linked', why: `why ${n.id}`, evidenceIds: []}));
  return {nodes, edges, height: Math.max(380, rows * 50 + 24)};
};

describe('graph camera', () => {
  it('fits the whole graph in the frame, centred, never above 100%', () => {
    const v = fitView({w: 900, h: 1000}, {w: 450, h: 400});
    expect(v.k).toBeCloseTo(0.368, 2);
    expect(v.x + 900 * v.k / 2).toBeCloseTo(225); // horizontally centred
    expect(fitView({w: 300, h: 200}, {w: 900, h: 600}).k).toBe(1);
  });

  it('zooms around the pointer, so the point under it stays put', () => {
    const v = {k: 1, x: 10, y: 20};
    const z = zoomAt(v, 2, 300, 200);
    expect(((300 - z.x) / z.k)).toBeCloseTo((300 - v.x) / v.k);
    expect(((200 - z.y) / z.k)).toBeCloseTo((200 - v.y) / v.k);
  });

  it('keeps zoom within its limits', () => {
    expect(zoomAt({k: 1, x: 0, y: 0}, 100, 0, 0).k).toBe(ZOOM.max);
    expect(zoomAt({k: 1, x: 0, y: 0}, 0.001, 0, 0).k).toBe(ZOOM.min);
  });

  it('resets to 100% from the left edge', () => {
    expect(resetView({w: 900, h: 400}, {w: 500, h: 400})).toEqual({k: 1, x: 0, y: 0});
  });
});

describe('EvidenceGraph canvas', () => {
  const setup = (rows = 3) => render(<EvidenceGraph graph={graph(rows)} onSource={vi.fn()} onFinding={vi.fn()} />);
  const zoom = () => screen.getByText(/^\d+%$/).textContent;
  const transform = () => document.querySelector('.graph-viewport')!.getAttribute('transform');

  it('zooms in and out, fits and resets from the controls', async () => {
    setup(20); // 1024 px tall: fitting shrinks it
    const fitted = zoom();
    expect(parseInt(fitted!)).toBeLessThan(100);
    await userEvent.click(screen.getByRole('button', {name: 'Zoom in'}));
    expect(parseInt(zoom()!)).toBeGreaterThan(parseInt(fitted!));
    await userEvent.click(screen.getByRole('button', {name: 'Zoom out'}));
    await userEvent.click(screen.getByRole('button', {name: 'Zoom out'}));
    expect(parseInt(zoom()!)).toBeLessThan(parseInt(fitted!));
    await userEvent.click(screen.getByRole('button', {name: 'Reset'}));
    expect(zoom()).toBe('100%');
    await userEvent.click(screen.getByRole('button', {name: 'Fit'}));
    expect(zoom()).toBe(fitted);
  });

  it('pans with the arrow keys when the canvas is focused', () => {
    setup();
    const before = transform();
    const canvas = screen.getByLabelText(/Evidence graph canvas/);
    fireEvent.keyDown(canvas, {key: 'ArrowRight'});
    expect(transform()).not.toBe(before);
    fireEvent.keyDown(canvas, {key: '0'});
    expect(transform()).toBe(before);
  });

  it('selects a node, shows it in the inspector and clears the selection', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', {name: /^doc1 label\. /}));
    expect(screen.getByText('doc1 detail')).toBeTruthy();
    expect(document.querySelector('.gnode.is-sel')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', {name: 'Clear selection'}));
    expect(screen.queryByText('doc1 detail')).toBeNull();
  });

  it('shows a minimap on request and lists every relationship as text', async () => {
    setup(4);
    await userEvent.click(screen.getByRole('button', {name: 'Minimap'}));
    expect(document.querySelectorAll('.mm-node')).toHaveLength(5);
    expect(screen.getByText(/Connection index · 4 relationships/)).toBeTruthy();
  });
});
