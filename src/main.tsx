import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initUiLanguage } from './i18n';
import './styles.css';

void initUiLanguage().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App /></React.StrictMode>
  );
});
