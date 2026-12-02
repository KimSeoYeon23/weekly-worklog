import { createRoot } from 'react-dom/client';
import { App } from './App';
import './carbon.scss';
import '../public/style.css';

const root = document.getElementById('root');
if (!root) throw new Error('앱을 표시할 영역을 찾지 못했어요.');
createRoot(root).render(<App />);
