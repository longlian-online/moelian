<script setup lang="ts">
import qqChatQr from '~/assets/community/qq-chat.png';
import qqFeedbackQr from '~/assets/community/qq-feedback.svg';

const submissionEmail = 'moelian@mail.longlian.online';
const tip = useTip();
const { trackFooterEmailCopy } = useAnalytics();
const copySubmissionEmail = async () => {
  try {
    await navigator.clipboard.writeText(submissionEmail);
    trackFooterEmailCopy();
    tip.success('投稿邮箱已复制');
  } catch {
    tip.error('复制失败，请手动复制邮箱地址');
  }
};

const year = useState('footer-year', () => new Date().getFullYear());
const copyrightYears = computed(() => formatCopyrightYearRange(year.value));
const channels = [
  {
    id: 'chat',
    label: '聊天水群',
    name: '聊天水群（moelian 交流群）',
    url: 'https://qm.qq.com/q/7vqfusomsw',
    qr: qqChatQr,
  },
  {
    id: 'feedback',
    label: '反馈群',
    name: 'moelian 反馈群',
    url: 'https://qm.qq.com/q/fqB6pF3f6o',
    qr: qqFeedbackQr,
  },
];
</script>

<template>
  <footer class="site-footer">
    <div class="footer-content">
      <div class="footer-main">
        <section class="footer-brand" aria-label="关于 moelian">
          <NavBrand />
          <h2>
            <span class="sr-only">研究一辈子女女关系</span>
            <BrandTagline aria-hidden="true" />
          </h2>
          <div class="footer-submission">
            <p>
              <a href="mailto:moelian@mail.longlian.online">{{ submissionEmail }}</a>
              <VBtn
                icon
                variant="text"
                size="small"
                class="footer-copy-email"
                title="复制投稿邮箱"
                aria-label="复制投稿邮箱"
                @click="copySubmissionEmail"
              >
                <VIcon icon="mdi:content-copy" size="14" />
              </VBtn>
            </p>
            <p>接受原创小说、原创漫画，以及个人或汉化组汉化的漫画、小说。</p>
            <p>作品须为百合相关题材，不收 TS、扶她题材。请避免露骨成人描写。</p>
          </div>
        </section>
        <div class="footer-aside">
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
          <section v-if="friendLinks.length > 0" class="footer-friends" aria-label="友情链接">
            <h3 class="footer-friends-title">友情链接</h3>
            <ul class="footer-friends-list">
              <li v-for="link in friendLinks" :key="link.id">
                <NuxtLink
                  class="footer-friend-card"
                  :to="link.url"
                  external
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span class="footer-friend-meta">
                    <span class="footer-friend-name">{{ link.name }}</span>
                    <span v-if="link.description" class="footer-friend-desc">{{
                      link.description
                    }}</span>
                  </span>
                  <svg
                    class="footer-friend-arrow"
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M7 17 17 7M9 7h8v8" />
                  </svg>
                </NuxtLink>
              </li>
            </ul>
          </section>
        </div>
      </div>

      <div class="footer-colophon">
        <span>© {{ copyrightYears }} <strong>moelian</strong></span>
        <NuxtLink to="/contact">意见反馈</NuxtLink>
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
  --footer-muted-color: #715d4e;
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
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding-bottom: 18px;
}
.footer-brand {
  --footer-title-size: clamp(17px, 1.8vw, 23px);
}
.footer-brand :deep(.brand-moelian) {
  width: 132px;
  height: 44px;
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
.footer-aside {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.footer-channels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 120px));
  justify-content: center;
  gap: 16px;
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
.footer-friends {
  min-width: 0;
  padding-top: 12px;
  border-top: 1px solid #efe3d2;
}
.footer-friends-title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--footer-muted-color);
}
.footer-friends-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.footer-friend-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 11px 8px 12px;
  border: 1px solid #eadbc7;
  border-left: 3px solid #df9462;
  border-radius: 6px;
  background: #faf4ea;
  text-align: left;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease,
    transform 0.2s ease;
}
.footer-friend-card:hover {
  border-color: #dec8aa;
  border-left-color: #c97744;
  background: #f5ead9;
  transform: translateY(-1px);
}
.footer-friend-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.footer-friend-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: #503e35;
  transition: color 0.2s ease;
}
.footer-friend-card:hover .footer-friend-name {
  color: #945431;
}
.footer-friend-desc {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--footer-muted-color);
}
.footer-friend-arrow {
  flex-shrink: 0;
  color: #b08f75;
  transition:
    color 0.2s ease,
    transform 0.2s ease;
}
.footer-friend-card:hover .footer-friend-arrow {
  color: #945431;
  transform: translate(1px, -1px);
}
.footer-colophon {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
  padding-top: 12px;
  border-top: 1px solid #e8d9c4;
  color: var(--footer-muted-color);
  font-size: 12px;
  line-height: 1.8;
}
.footer-colophon strong {
  font-weight: 500;
}
@media (min-width: 1001px) {
  .footer-brand :deep(.brand-moelian) {
    width: 156px;
    height: 52px;
  }

  .footer-content {
    padding-inline: max(36px, calc((100% - 1240px) / 2));
  }
  .footer-main {
    flex-direction: row;
    align-items: center;
    justify-content: center;
    gap: clamp(40px, 5vw, 72px);
  }
  .footer-brand {
    flex: 0 1 auto;
  }
  .footer-aside {
    display: contents;
  }
  .footer-channels {
    flex: 0 0 220px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }
  .footer-friends {
    flex: 0 0 256px;
    padding-top: 0;
    border-top: 0;
  }
  .footer-channel img {
    width: min(72px, 100%);
  }
}
@media (max-width: 1000px) and (min-width: 701px) {
  .footer-content {
    padding-inline: 26px;
  }
  .footer-main {
    gap: 22px;
  }
  .footer-brand h2 {
    margin-top: 12px;
  }
  .footer-aside {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 28px;
  }
  .footer-friends {
    flex: 0 1 268px;
    padding-top: 0;
    border-top: 0;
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
    align-items: center;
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
  .footer-aside {
    width: min(100%, 260px);
    gap: 14px;
  }
  .footer-friends-title {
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
