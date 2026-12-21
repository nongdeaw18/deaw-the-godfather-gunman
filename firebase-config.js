// Firebase v10+ Modular SDK (CDN)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyBMYB38x1JIt3SheVt399k7sWnZx6pg_CU',
  authDomain: 'deaw-godfather-gunman.firebaseapp.com',
  databaseURL: 'https://deaw-godfather-gunman-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'deaw-godfather-gunman',
  storageBucket: 'deaw-godfather-gunman.firebasestorage.app',
  messagingSenderId: '381599704049',
  appId: '1:381599704049:web:9d80284de28281f68b1a50',
};

export const isFirebaseConfigured =
  firebaseConfig.apiKey !== 'YOUR_API_KEY' &&
  firebaseConfig.databaseURL.indexOf('YOUR_PROJECT_ID') === -1;

let app = null;
let db = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  db = getDatabase(app);
}

export { app, db };
