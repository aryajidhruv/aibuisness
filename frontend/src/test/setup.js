// jsdom has no layout engine; React Flow needs these browser APIs to mount
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = ResizeObserverStub
globalThis.DOMMatrixReadOnly = class { constructor() { this.m22 = 1 } }
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 800 })
window.confirm = () => true
