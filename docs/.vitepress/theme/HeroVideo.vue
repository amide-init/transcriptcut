<script setup lang="ts">
import { ref } from "vue";
import { withBase } from "vitepress";

// The home page hero: the promo video on YouTube. Until it's clicked it is
// just the thumbnail and a play button, so the page doesn't load YouTube's
// player (or its cookies: youtube-nocookie.com) for visitors who don't watch.
const VIDEO_ID = "8AC7MK1rxEQ";
const playing = ref(false);
const embedUrl = `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?autoplay=1&rel=0&playsinline=1`;
</script>

<template>
  <div class="hero-video">
    <iframe
      v-if="playing"
      :src="embedUrl"
      title="transcriptcut promo: edit video like you edit a doc"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowfullscreen
    />
    <button
      v-else
      type="button"
      class="poster"
      aria-label="Play the transcriptcut promo video"
      @click="playing = true"
    >
      <img :src="withBase('/promo-poster.jpg')" alt="" />
      <span class="watch">
        <span class="play" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>
        </span>
        <span class="label">Watch the 40-second tour</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.hero-video {
  position: relative;
  width: 100%;
  max-width: 720px;
  aspect-ratio: 16 / 9;
  border-radius: 24px;
  border: 3px solid #202124;
  /* A solid offset shadow in Google blue: the playful I/O frame. */
  box-shadow: 10px 10px 0 0 var(--g-blue, #4285f4);
  background: #11131a;
  overflow: hidden;
}
.hero-video iframe,
.poster,
.poster img {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
.poster {
  position: relative;
  padding: 0;
  cursor: pointer;
  background: none;
}
.poster img {
  object-fit: cover;
  transition: transform 0.4s ease;
}
.poster:hover img {
  transform: scale(1.03);
}
.watch {
  position: absolute;
  left: 16px;
  bottom: 16px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 6px 16px 6px 6px;
  border-radius: 999px;
  background: #fff;
  color: #202124;
  font-size: 14px;
  font-weight: 600;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
  transition: transform 0.2s ease;
}
.poster:hover .watch {
  transform: translateY(-2px) scale(1.04);
}
.play {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #fff;
  background: var(--g-red, #ea4335);
}
.play svg {
  width: 16px;
  height: 16px;
  margin-left: 2px;
}
@media (max-width: 640px) {
  .hero-video {
    border-radius: 18px;
    box-shadow: 6px 6px 0 0 var(--g-blue, #4285f4);
  }
  .watch {
    left: 10px;
    bottom: 10px;
    font-size: 12px;
    padding-right: 12px;
  }
  .play {
    width: 26px;
    height: 26px;
  }
}
</style>
