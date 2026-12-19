import {afterEach, vi} from 'vitest';
import {cleanup, configure} from '@testing-library/react';

// The Workbench renders a dozen panels from stubbed requests; under a busy machine that can pass the 1 s default.
configure({asyncUtilTimeout: 4000});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  sessionStorage.clear();
});

// jsdom has no CSS.escape, which the Astryx Dialog uses; browsers all do.
if (!globalThis.CSS?.escape) {
  (globalThis as {CSS?: object}).CSS = {...globalThis.CSS, escape: (s: string) => s.replace(/[^\w-]/g, c => `\\${c}`)};
}

// jsdom has no modal <dialog> methods, which the Astryx Dialog calls; browsers all do.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}
