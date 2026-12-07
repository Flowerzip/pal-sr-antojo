# Pal Sr Antojo (PWA)
K-food, esquites y más · Cuitláhuac, Veracruz.

PWA estática: menú, carrito, pago/pedido, cuenta, landing y "sobre nosotros".

## Probar local
`python3 -m http.server 8080` y abre http://localhost:8080

## Backend
Ver `backend/` (Node + Express + SQLite). Copia `.env.example` a `.env`, `npm install`, `npm start`.

## Configurar pagos
En `index.html`, objeto `CONFIG`: pon en `checkoutEndpoint` la URL de tu backend (Stripe / Mercado Pago) que responda `{ "url": "..." }`.

## Publicar
GitHub Pages (Settings → Pages → rama `main`, carpeta `/root`).
