import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import App from './App';

// Theme: 'sky' (default, night-sky backdrop) or 'plain'. Settings can change it via setTheme().
export type Theme = 'sky' | 'plain';
export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('lc:theme', t); } catch { /* ignore */ }
}
document.documentElement.dataset.theme = (localStorage.getItem('lc:theme') as Theme) || 'sky';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
