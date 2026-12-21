# ซุ้มมือปืนเจ้าพ่อเดียว Deaw The God father Gunman

เว็บเกม **AR Camera Shooter (Mobile-First)** เล่นออนไลน์หลายคนผ่านกล้องหลังมือถือ, GPS, เข็มทิศ, Shake to Reload และ Firebase Realtime Database (รองรับแพ็กเกจฟรี Spark Plan และโฮสต์บน GitHub Pages)

---

## 1. วิธีตั้งค่า Firebase (`firebase-config.js`)

1. ไปที่ [Firebase Console](https://console.firebase.google.com/) แล้วสร้างโปรเจกต์ใหม่ (หรือเลือกโปรเจกต์เดิม)
2. เปิดเมนู **Build → Realtime Database** และกด **Create Database** (เลือก region ที่ใกล้ที่สุด เช่น `asia-southeast1`)
3. ไปที่ **Project Settings (รูปเฟือง) → General → Your apps** กดเพิ่ม Web App (`</>`) แล้วคัดลอกออบเจกต์ `firebaseConfig`
4. เปิดไฟล์ `firebase-config.js` แล้วนำค่าที่ได้มาแทนที่ placeholder:

```js
export const firebaseConfig = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  databaseURL: 'https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.appspot.com',
  messagingSenderId: 'YOUR_SENDER_ID',
  appId: 'YOUR_APP_ID',
};
```

---

## 2. Firebase Realtime Database Rules (จำกัดขอบเขตค่า `hp` กันโกงเบื้องต้น)

นำ Rules ด้านล่างไปวางในแท็บ **Realtime Database → Rules** เพื่อตรวจสอบชนิดข้อมูลและจำกัดไม่ให้ค่า `hp` ติดลบหรือเกินกว่า `meta.maxHp` ของห้อง:

```json
{
  "rules": {
    "rooms": {
      "$roomCode": {
        ".read": true,
        "meta": {
          ".write": true,
          "maxHp": {
            ".validate": "newData.isNumber() && newData.val() >= 20 && newData.val() <= 1000"
          },
          "damage": {
            ".validate": "newData.isNumber() && newData.val() >= 5 && newData.val() <= 500"
          },
          "maxAmmo": {
            ".validate": "newData.isNumber() && newData.val() >= 1 && newData.val() <= 50"
          }
        },
        "players": {
          "$uid": {
            ".write": true,
            "hp": {
              ".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= root.child('rooms').child($roomCode).child('meta').child('maxHp').val()"
            },
            "team": {
              ".validate": "newData.val() === 'red' || newData.val() === 'blue'"
            },
            "alive": {
              ".validate": "newData.isBoolean()"
            }
          }
        }
      }
    }
  }
}
```

---

## 3. การโฮสต์บน GitHub Pages

1. อัปโหลดไฟล์ทั้งหมด (`index.html`, `style.css`, `app.js`, `firebase-config.js`, `README.md`) ขึ้น GitHub Repository
2. ไปที่ **Settings → Pages** เลือก Branch `main` และโฟลเดอร์ `/ (root)`
3. เปิดลิงก์ HTTPS ที่ได้บนมือถือ (จำเป็นต้องใช้ HTTPS เพื่อให้เบราว์เซอร์อนุญาตกล้องหลัง, GPS และเซนเซอร์เขย่า/เข็มทิศ)
