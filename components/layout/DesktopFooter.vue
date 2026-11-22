<script setup lang="ts">
import { trackFooterEmailCopy } from '~/composables/useAnalytics';
import { publicAssets } from '~/utils/assets';

const submissionEmail = 'moelian@mail.longlian.online';
const { $tip } = useNuxtApp();
const copySubmissionEmail = async () => {
  try {
    await navigator.clipboard.writeText(submissionEmail);
    trackFooterEmailCopy();
    $tip('投稿邮箱已复制', { color: 'success' });
  } catch {
    $tip('复制失败，请手动复制邮箱地址', { color: 'error' });
  }
};

const year = useState('footer-year', () => new Date().getFullYear());
const channels = [
  {
    id: 'bilibili',
    label: 'bilibili',
    name: '夢怜龍華 · bilibili',
    url: 'https://space.bilibili.com/3546956804655680',
    qr: publicAssets.bilibiliQr,
  },
  {
    id: 'yamibo',
    label: '百合会',
    name: '夢怜龍華 · 百合会',
    url: 'https://bbs.yamibo.com/space-uid-664313.html',
    qr: publicAssets.yamiboQr,
  },
  {
    id: 'chat',
    label: '聊天水群',
    name: '夢怜龍華水群区域',
    url: 'https://qm.qq.com/q/7vqfusomsw',
    qr: publicAssets.qqChatQr,
  },
  {
    id: 'join',
    label: '加入我们',
    name: '夢怜龍華组审核群',
    url: 'https://qm.qq.com/q/VruI3cSc0w',
    qr: publicAssets.qqJoinQr,
  },
];
</script>

<template>
  <footer class="site-footer">
    <div class="footer-content">
      <div class="footer-main">
        <section class="footer-brand" aria-label="关于 moelian">
          <NavBrand compact />
          <h2>
            <span class="sr-only">研究一辈子女女关系</span>
            <BrandTagline aria-hidden="true" />
          </h2>
          <div class="footer-submission">
            <p>
              <a href="mailto:moelian@mail.longlian.online">{{ submissionEmail }}</a>
              <v-btn
                icon
                variant="text"
                size="small"
                class="footer-copy-email"
                title="复制投稿邮箱"
                aria-label="复制投稿邮箱"
                @click="copySubmissionEmail"
              >
                <v-icon icon="mdi-content-copy" size="14" />
              </v-btn>
            </p>
            <p>接受原创小说、原创漫画，以及个人或汉化组汉化的漫画、小说。</p>
            <p>作品须为百合相关题材，不收 TS、扶她题材。请避免露骨成人描写。</p>
          </div>
        </section>
        <nav class="footer-channels" aria-label="社区链接">
          <NuxtLink
            v-for="channel in channels"
            :key="channel.id"
            class="footer-channel"
            :to="channel.url"
            external
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="channel.name"
          >
            <img :src="channel.qr" alt="" width="64" height="64" />
            <span>{{ channel.label }}</span>
          </NuxtLink>
        </nav>
      </div>

      <div class="footer-colophon">
        <span>© {{ year }} <strong>moelian</strong></span>
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer"
          >粤ICP备2025414593号-1</a
        >
        <span
          >Powered by
          <a href="https://nuxt.com/" target="_blank" rel="noopener noreferrer">Nuxt 4</a></span
        >
      </div>
    </div>
  </footer>
</template>

<style scoped>
.site-footer {
  width: 100%;
  padding: 0;
  background: #eee3d3;
  color: #655043;
}
.footer-content {
  width: 100%;
  margin: 0;
  padding: 24px 36px 12px;
  background: #fffcf6;
  border: 1px solid #e7d7c0;
  border-top: 3px solid #df9462;
  border-radius: 0;
}
.footer-main {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(180px, 0.7fr) minmax(260px, 1fr);
  gap: 28px;
  align-items: start;
  padding-bottom: 18px;
}
.footer-brand {
  --footer-title-size: clamp(17px, 1.8vw, 23px);
}
.footer-brand h2 {
  margin: 14px 0 0;
  font-size: var(--footer-title-size);
  white-space: nowrap;
  line-height: 1.6;
  font-weight: 400;
  color: #503e35;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.site-footer a {
  color: inherit;
  text-decoration: none;
}
.footer-channels {
  grid-column: 2 / -1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  text-align: center;
}
.footer-channel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}
.footer-channel img {
  display: block;
  width: min(64px, 100%);
  height: auto;
}
.footer-submission {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.7;
}
.footer-submission a {
  font-size: var(--footer-title-size);
  color: #945431;
  text-decoration: underline;
  overflow-wrap: anywhere;
}
.footer-copy-email {
  margin-inline-start: -4px;
  vertical-align: middle;
}
.site-footer a:hover {
  color: #a56843;
}
.site-footer a:focus-visible {
  outline: 2px solid #c7976d;
  outline-offset: 4px;
  border-radius: 3px;
}
.footer-colophon {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
  padding-top: 12px;
  border-top: 1px solid #e8d9c4;
  color: #8e7867;
  font-size: 12px;
  line-height: 1.8;
}
.footer-colophon strong {
  font-weight: 500;
}
@media (min-width: 1001px) {
  .footer-brand :deep(.brand-moelian) {
    width: 112px;
    height: 38px;
  }
  .footer-brand :deep(.brand-chinese) {
    width: 100px;
    height: 48px;
  }
  .footer-brand :deep(.brand-cross) {
    width: 16px;
    height: 16px;
  }

  .footer-content {
    padding-inline: max(36px, calc((100% - 1240px) / 2));
  }
  .footer-main {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 32px;
    align-items: center;
  }
  .footer-channels {
    width: min(100%, 440px);
    justify-self: end;
  }
  .footer-channel img {
    width: min(72px, 100%);
  }
}
@media (max-width: 1000px) {
  .footer-channels {
    grid-column: 1 / -1;
  }
}
@media (max-width: 1000px) and (min-width: 701px) {
  .footer-content {
    padding-inline: 26px;
  }
  .footer-main {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: 24px 36px;
  }
  .footer-brand {
    grid-column: 1 / -1;
  }
  .footer-brand h2 {
    margin-top: 12px;
  }
}
@media (max-width: 700px) {
  .site-footer {
    padding: 0;
  }
  .footer-content {
    padding: 20px 20px 12px;
    border-radius: 0;
  }
  .footer-main {
    grid-template-columns: 1fr;
    gap: 18px;
    padding-bottom: 16px;
  }
  .footer-brand h2 {
    margin: 12px 0 0;
  }
  .footer-brand {
    --footer-title-size: clamp(17px, 5vw, 21px);
    text-align: center;
  }
  .footer-colophon {
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 5px;
    padding-top: 14px;
    font-size: 11px;
  }
  .footer-colophon > a {
    order: 0;
    width: 100%;
  }
}
</style>
