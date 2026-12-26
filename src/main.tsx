import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./styles/fonts.css";
import "./styles/index.css";
import "./story/character-filter.css";
import "./styles/idoly-theme.css";
import "./styles/mobile.css";
import "./shared/card-lightbox.css";
import "./styles/select.css";
import "./styles/panel-layout.css";
import "./motion/site-motion.css";

// A dialog can receive keyboard-style focus after a pointer activates it.
// Distinguish touch from mouse hover, and restore keyboard feedback on Tab.
const root = document.documentElement;
if (matchMedia('(pointer: coarse)').matches) root.dataset.pointerInput = 'touch';
document.addEventListener('pointerdown', event => {
  const kind = event.pointerType === 'mouse' ? 'mouse' : 'touch';
  if (root.dataset.pointerInput !== kind) root.dataset.pointerInput = kind;
}, true);
// A laptop may switch back to a mouse without a click after a touch.
document.addEventListener('pointerover', event => {
  if (event.pointerType === 'mouse' && root.dataset.pointerInput === 'touch' && matchMedia('(hover: hover)').matches) {
    root.dataset.pointerInput = 'mouse';
  }
}, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' || (!event.metaKey && !event.altKey && !event.ctrlKey)) delete root.dataset.pointerInput;
}, true);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
