import { createRoot } from 'react-dom/client';
import { today } from '@core';
import { Page } from './Page';
import './cooked.css';

createRoot(document.getElementById('root')!).render(<Page today={today()} />);
