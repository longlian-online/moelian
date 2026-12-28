<script setup lang="ts">
defineOptions({ name: 'SubmissionCenterPage' });
usePageSeo({ title: '投稿中心', indexable: false });
const { user, hydrated, loading } = storeToRefs(useUserAuthStore());
watchEffect(() => {
  if (import.meta.client && hydrated.value && !loading.value && !user.value?.canSubmit)
    void navigateTo('/submissions', { replace: true });
});
</script>

<template>
  <div class="submission-center">
    <template v-if="user?.canSubmit">
      <h1>投稿中心</h1>
      <SubmissionDashboard :key="user.id" />
    </template>
    <VProgressLinear v-else-if="!hydrated || loading" indeterminate aria-label="正在加载投稿中心" />
  </div>
</template>

<style scoped>
.submission-center {
  width: min(100%, 940px);
  margin: 0 auto;
  padding: clamp(20px, 4vw, 42px) clamp(16px, 3vw, 28px) 60px;
  color: #503a30;
}
.submission-center h1 {
  margin-bottom: 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid #e7d8c7;
  font-size: clamp(22px, 3vw, 26px);
  line-height: 1.4;
}
</style>
