import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { applyBusinessTheme } from './lib/business';

applyBusinessTheme(); // tema bisnis terakhir yang dipilih (bertahan saat halaman dimuat ulang)

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
