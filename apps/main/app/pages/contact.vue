<script setup lang="ts">
import { z } from 'zod';

import { PublicFeedbackSubmitBodySchema } from '@moelian/contracts/public';

defineOptions({ name: 'SiteFeedbackPage' });
definePageMeta({ layoutClass: 'contact-layout' });
defineRouteRules({
  ssr: false,
  headers: {
    'cache-control': 'public, max-age=0, s-maxage=300',
    'x-robots-tag': 'noindex, follow',
  },
});
useSeoMeta({
  robots: 'noindex, follow',
  title: `意见反馈 - ${siteMeta.name}`,
});

const tip = useTip();
const publicApi = usePublicApi();
const contentId = `feedback-content-${useId()}`;
const contactId = `feedback-contact-${useId()}`;
const content = ref('');
const contact = ref('');
const attempted = ref(false);
const submitting = ref(false);
const validation = computed(() =>
  PublicFeedbackSubmitBodySchema.safeParse({ content: content.value, contact: contact.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);

const submit = async () => {
  if (submitting.value) return;
  attempted.value = true;
  const result = validation.value;
  if (!result.success) return;

  submitting.value = true;
  try {
    await publicApi.feedbacks.submit({ body: result.data });
    attempted.value = false;
    content.value = '';
    contact.value = '';
    tip.success('感谢您提供的意见！');
  } catch (error: unknown) {
    if (
      extractOrpcErrorCode(error) === 'TOO_MANY_REQUESTS' ||
      extractOrpcErrorStatus(error) === 429
    ) {
      tip.error(formatRetryAfterMessage(extractRetryAfterSeconds(error)));
      return;
    }
    tip.error('似乎出了些问题...');
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <section class="contact-page">
    <VContainer class="contact-container">
      <header class="contact-heading">
        <h1>意见反馈</h1>
        <p>
          非常感谢你愿意为 moelian 提意见，<span class="contact-heading-continuation"
            >和我一起把它做得更好。</span
          >
        </p>
      </header>
      <VSheet class="contact-panel" border>
        <form class="contact-form" novalidate :aria-busy="submitting" @submit.prevent="submit">
          <div>
            <label class="contact-label" :for="contentId">
              你的意见 <span class="text-error" aria-hidden="true">*</span>
            </label>
            <VTextarea
              :id="contentId"
              v-model="content"
              class="contact-field"
              placeholder="写下你的意见，这对我们真的非常重要。至少五个字"
              required
              variant="outlined"
              rounded="lg"
              rows="5"
              persistent-placeholder
              hide-details="auto"
              :readonly="submitting"
              :error-messages="errors.content"
            />
          </div>
          <div>
            <label class="contact-label" :for="contactId">
              怎么联系你？ <span class="contact-optional">选填</span>
            </label>
            <VTextField
              :id="contactId"
              v-model="contact"
              class="contact-field"
              placeholder="邮箱/qq号，方便后续回复进度"
              persistent-placeholder
              variant="outlined"
              rounded="lg"
              hide-details="auto"
              :readonly="submitting"
              :error-messages="errors.contact"
            />
          </div>
          <div class="contact-actions">
            <VBtn
              class="contact-submit"
              type="submit"
              variant="outlined"
              rounded="lg"
              size="large"
              :loading="submitting"
              :disabled="submitting"
            >
              <template #prepend>
                <svg
                  aria-hidden="true"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M22 2 15 22l-4-9-9-4 20-7Z M22 2 11 13" />
                </svg>
              </template>
              提交意见
            </VBtn>
          </div>
        </form>
      </VSheet>
    </VContainer>
  </section>
</template>

<style scoped>
.contact-page {
  --contact-ink: #48392f;
  --contact-muted: #786454;
  --contact-accent: #996866;
  --contact-line: #e7d8c7;
  background: #fdfaf8;
  color: var(--contact-ink);
}
.contact-container {
  width: 100%;
  max-width: 1100px;
  padding: clamp(24px, 4vw, 48px) clamp(16px, 3vw, 32px);
}
.contact-heading {
  padding-block-end: clamp(20px, 3vw, 28px);
  border-bottom: 1px solid var(--contact-line);
}
.contact-heading h1 {
  margin-block-end: 10px;
  font-size: clamp(1.75rem, 3vw, 2.25rem);
  line-height: 1.3;
}
.contact-heading p {
  color: var(--contact-muted);
  line-height: 1.7;
}
@media (max-width: 760px) {
  .contact-heading {
    padding-block-end: 0;
    border-bottom: 0;
  }
  .contact-heading-continuation {
    display: block;
  }
}
.contact-panel {
  margin-block-start: clamp(16px, 3vw, 24px);
  padding: clamp(16px, 4vw, 32px);
  border-color: var(--contact-line);
  background: #fffaf1;
  color: inherit;
}
.contact-form {
  display: grid;
  gap: clamp(18px, 3vw, 26px);
}
.contact-label {
  display: block;
  margin-block-end: 8px;
  font-weight: 700;
}
.contact-optional {
  margin-inline-start: 4px;
  color: var(--contact-muted);
  font-size: 0.875rem;
  font-weight: 400;
}
.contact-field :deep(.v-field) {
  background: #fffdfa;
}
.contact-field :deep(.v-field:not(.v-field--error) .v-field__outline) {
  color: var(--contact-accent);
  --v-field-border-opacity: 0.4;
}
.contact-field :deep(.v-field__input::placeholder) {
  color: var(--contact-muted);
  opacity: 1;
}
.contact-actions {
  text-align: center;
}
.contact-submit {
  width: min(100%, 360px);
  color: var(--contact-accent);
  font-weight: 700;
}
</style>
