# TapNexa — Tap. Review. Done. ⭐

**TapNexa** is an NFC review card and dynamic QR platform that helps local businesses collect more Google reviews — without asking customers to search, type, or struggle.

A customer simply **taps the card** (or scans the QR code) at the counter, picks a star rating, chooses a few keywords, and TapNexa instantly writes a natural review for them. One tap copies it and opens Google — paste, post, done. The whole thing takes under 30 seconds.

🌐 **Live:** https://gettapnexa.netlify.app

---

## ✨ Features

- **NFC + Dynamic QR cards** — one printed card, reassignable to any business anytime from the admin panel
- **AI review drafts** — keyword-based, natural-sounding reviews generated in seconds
- **One-tap Google posting** — copy-and-post flow straight to the business's Google listing
- **Business portal** — live stats, 7-day activity chart, review feed
- **AI Review Replier** — polite, on-tone replies to customer reviews
- **Owner admin** — add businesses, assign/reassign/disable cards, scan counts, downloadable QR codes
- **Social links** — Instagram, WhatsApp and website shown on the customer page
- **Mobile-first** — designed for the phone in the customer's hand

## 🛠️ Built With

- HTML · CSS · JavaScript (Tailwind CSS)
- Firebase (Authentication + Firestore)
- Netlify hosting

## 📁 Project Structure

```
index.html            App shell (customer, portal and owner routes)
css/styles.css        Custom styles
js/tailwind-config.js Tailwind theme configuration
js/firebase-config.js Firebase web config + owner email
js/app.js             Application logic
firestore.rules       Firestore security rules (reference copy — see note)
```

> **Note:** `firestore.rules` is a reference copy reconstructed from the code. Before publishing it, compare with the rules currently live in the Firebase console and test card links, portal links and owner login.

## 🎯 Who It's For

Cafes, restaurants, salons, clinics, gyms and every local business that lives on its Google rating. More reviews → better ranking → more customers walking in.

## 👥 By Ascendra

Built by **Divyansh and Harshit Bindal** — Ascendra builds websites and digital systems for local businesses in Ambala, India.
