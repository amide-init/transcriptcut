import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import type { Theme } from "vitepress";
import HeroVideo from "./HeroVideo.vue";
import "./style.css";

// The default theme, with the promo video in the home page hero's image slot.
export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "home-hero-image": () => h(HeroVideo),
    }),
} satisfies Theme;
