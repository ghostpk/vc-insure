import '@testing-library/jest-dom/vitest'

// jsdom ไม่มี matchMedia (SweetAlert และบางคอมโพเนนต์เรียกใช้)
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

// jsdom ไม่มี scrollTo
window.scrollTo = () => {}
