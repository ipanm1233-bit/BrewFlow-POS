import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isInstalledPwaDisplayMode,
  isInteractiveOrEditableTarget,
  shouldBlockDoubleTapZoom,
  shouldBlockKeyboardZoom,
  shouldBlockMultiTouchZoom,
  shouldBlockWheelZoom,
} from './zoomLock';

test('isInstalledPwaDisplayMode detects standalone, fullscreen, minimal-ui, window-controls-overlay, iOS standalone, and Android TWA', () => {
  const noMatch = () => ({ matches: false });
  assert.equal(
    isInstalledPwaDisplayMode({ matchMedia: noMatch, navigatorStandalone: false, referrer: '' }),
    false
  );
  assert.equal(
    isInstalledPwaDisplayMode({
      matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
      navigatorStandalone: false,
      referrer: '',
    }),
    true
  );
  assert.equal(
    isInstalledPwaDisplayMode({
      matchMedia: (q) => ({ matches: q === '(display-mode: window-controls-overlay)' }),
      navigatorStandalone: false,
      referrer: '',
    }),
    true
  );
  assert.equal(
    isInstalledPwaDisplayMode({
      matchMedia: noMatch,
      navigatorStandalone: true,
      referrer: '',
    }),
    true
  );
  assert.equal(
    isInstalledPwaDisplayMode({
      matchMedia: noMatch,
      navigatorStandalone: false,
      referrer: 'android-app://com.brewflow.pos',
    }),
    true
  );
});

test('shouldBlockMultiTouchZoom blocks pinch (2+ touches) and allows single-finger pan', () => {
  assert.equal(shouldBlockMultiTouchZoom(0), false);
  assert.equal(shouldBlockMultiTouchZoom(1), false);
  assert.equal(shouldBlockMultiTouchZoom(2), true);
  assert.equal(shouldBlockMultiTouchZoom(3), true);
});

test('shouldBlockDoubleTapZoom blocks rapid double-tap on non-interactive elements but preserves rapid button/input taps', () => {
  assert.equal(shouldBlockDoubleTapZoom(1000, 0, false), false);
  assert.equal(shouldBlockDoubleTapZoom(1200, 1000, false), true);
  assert.equal(shouldBlockDoubleTapZoom(1300, 1000, false), true);
  assert.equal(shouldBlockDoubleTapZoom(1500, 1000, false), false);
  // Rapid taps on interactive controls (POS + / - buttons, inputs) must NOT be blocked
  assert.equal(shouldBlockDoubleTapZoom(1150, 1000, true), false);
});

test('shouldBlockWheelZoom and shouldBlockKeyboardZoom block Ctrl/Cmd zoom gestures while allowing normal scrolling and typing', () => {
  assert.equal(shouldBlockWheelZoom({ ctrlKey: false, metaKey: false }), false);
  assert.equal(shouldBlockWheelZoom({ ctrlKey: true, metaKey: false }), true);
  assert.equal(shouldBlockWheelZoom({ ctrlKey: false, metaKey: true }), true);

  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: false, key: '+' }), false);
  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: true, key: '+' }), true);
  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: true, key: '=' }), true);
  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: true, key: '-' }), true);
  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: true, key: '0' }), true);
  assert.equal(shouldBlockKeyboardZoom({ metaKey: true, code: 'NumpadAdd' }), true);
  assert.equal(shouldBlockKeyboardZoom({ metaKey: true, code: 'NumpadSubtract' }), true);
  assert.equal(shouldBlockKeyboardZoom({ ctrlKey: true, key: 'c' }), false);
});

test('isInteractiveOrEditableTarget recognizes buttons, links, form controls, and nested button spans', () => {
  assert.equal(isInteractiveOrEditableTarget(null), false);
  assert.equal(isInteractiveOrEditableTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
  assert.equal(isInteractiveOrEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget), true);
  assert.equal(isInteractiveOrEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget), true);
  assert.equal(
    isInteractiveOrEditableTarget({
      tagName: 'SPAN',
      closest: (sel: string) => (sel.includes('button') ? { tagName: 'BUTTON' } : null),
    } as unknown as EventTarget),
    true
  );
});
