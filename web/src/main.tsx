import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import App from './App';
import { applyAppearance, setBackdrop, type Backdrop } from './components/shell/appearance';

// Palette and backdrop: public/palette-boot.js sets them before first paint; this repeats it in case
// that script did not run (tests, dev tools). Settings > Appearance changes them.
export type Theme = Backdrop;
export function setTheme(t: Theme) {
  setBackdrop(t);
}
applyAppearance();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
