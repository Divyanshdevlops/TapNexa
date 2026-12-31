# TapNexa — Tap. Review. Done. ⭐

**TapNexa** is an NFC review card and dynamic QR platform that helps local businesses collect more Google reviews — without asking customers to search, type, or struggle.

A customer simply **taps the card** (or scans the QR code) at the counter, picks a star rating, chooses a few keywords, and TapNexa instantly writes a natural, organic-sounding review for them. One tap copies it and opens the business's Google star-rating page — paste, post, done. The whole thing takes under 30 seconds.

🌐 **Live:** https://gettapnexa.web.app

---

## ✨ Version 2 — Reel Glass

- **Customer page** — dark layered glass with fire-amber ambient light, star rating, sentiment chips, organic review drafts that never repeat, copy & post on Google, business social links (Instagram, WhatsApp, Google, website)
- **Google Maps link → review link** — paste a Maps link while adding a business; TapNexa generates the direct star-rating review link automatically (Copy / Test built in)
- **QR Manager** — print-first-assign-later batches of 10 / 15 / 20 with unique batch IDs, downloadable print sheet, classic black-and-white QRs carrying the full `https://gettapnexa.web.app/?c=CODE` link
- **Scan & Assign** — camera opens directly from the top tile; assigned cards stay locked to their business, free cards get an assign dropdown, hold-to-disable with red fill
- **NFC** — copyable card link for NFC Tools, plus Write to NFC tag from the browser on Android Chrome (iPhone cannot write tags from the browser)
- **Overview** — live businesses, card & batch health, top businesses by scans, recent activity history
- **Production touches** — toast with undo, skeleton loaders, empty states, clear form errors, debounced search, keyboard awareness, vibration haptics (Android), responsive phone / tablet / laptop, Privacy Policy + Terms with consent line

Opening the root URL goes straight to owner admin sign-in. Customers reach the review page only through a card link (?c=CODE). Customers never see admin controls.

## 🛠️ Built With

- HTML · CSS · JavaScript (Clash Display + Inter)
- Firebase (Authentication + Firestore + Hosting, free Spark plan)
- GitHub Actions auto-deploy on push to `main`

## 📁 Project Structure

```
index.html            App shell (customer + admin)
privacy.html          Privacy Policy
terms.html            Terms & Conditions
css/styles.css        Reel Glass design system
js/firebase-config.js Firebase web config + owner email
js/app.js             Application logic
firestore.rules       Firestore security rules
firebase.json         Hosting config
```

## 🔐 Firestore Rules Note

`firestore.rules` in this repo matches the live rules, plus one extra line that lets customers bump a card's scan counter by exactly 1 (nothing else). **Publish the repo version in Firebase console → Firestore → Rules** to switch scan counting on; until then scans simply are not counted and everything else works. Businesses/cards are public-read and owner-write; batches and activity live in owner-only `config` docs.

## 🎯 Who It's For

Cafes, restaurants, salons, clinics, gyms and every local business that lives on its Google rating. More reviews → better ranking → more customers walking in.

## 👥 By Ascendra

Built by **Divyansh and Harshit Bindal** — Ascendra builds websites and digital systems for local businesses.
