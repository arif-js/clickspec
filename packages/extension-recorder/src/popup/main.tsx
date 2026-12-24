import { createRoot } from 'react-dom/client';
import 'raditail/theme/styles.css';
import './popup.css';
import { Popup } from './Popup';

createRoot(document.getElementById('root')!).render(<Popup />);
