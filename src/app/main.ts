import './styles.css';
import { mountBubbleDesk } from './app';

const root = document.getElementById('app');
if (root === null) throw new Error('页面缺少 #app 容器');
mountBubbleDesk(root);
