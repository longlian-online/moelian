<script setup lang="ts">
const drawer = inject('drawer-state', ref(false));
</script>

<template>
  <v-navigation-drawer v-model="drawer" temporary location="left" color="#fffaf1" :width="180">
    <div class="drawer-brand"><NavBrand /></div>
    <v-divider />
    <v-tabs direction="vertical" color="#a8786f" slider-color="#a8786f" class="my-drawer-tabs">
      <v-tab value="manga" to="/manga">
        <v-icon start icon="mdi-image-multiple" />
        漫画
      </v-tab>
      <v-tab value="novel" to="/novel">
        <v-icon start icon="mdi-book" />
        小说
      </v-tab>
      <v-tab value="classify" to="/classify">
        <v-icon start icon="mdi-tag" />
        分类
      </v-tab>
      <v-tab value="setting" to="/setting">
        <v-icon start icon="mdi-cog" />
        设置
      </v-tab>
      <v-tab value="contact" to="/contact">
        <v-icon start icon="mdi-help-circle" />
        反馈
      </v-tab>
    </v-tabs>
    <v-divider />
    <div class="drawer-account">
      <UserAccountMenu drawer />
    </div>
  </v-navigation-drawer>
</template>

<style scoped>
.drawer-brand {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 56px;
  padding: 0 16px;
  background: #fffaf1;
}
.drawer-brand :deep(.brand-moelian) {
  width: 96px;
  height: 32px;
}
.drawer-account {
  padding: 6px 0;
}
</style>
