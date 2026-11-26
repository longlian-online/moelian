<script setup lang="ts">
const { smAndDown } = useVDisplay();
</script>

<template>
  <v-navigation-drawer permanent :rail="smAndDown">
    <v-list-item link title="数据看板" to="/admin" exact prepend-icon="mdi-chart-box-outline" />
    <v-divider />
    <v-list-item link title="项目管理" to="/admin/works" prepend-icon="mdi-folder-multiple" />

    <v-divider />

    <v-list-item link title="用户管理" prepend-icon="mdi-account-group" to="/admin/user" />

    <v-divider />
    <v-list-item link title="标签管理" prepend-icon="mdi-tag-multiple" to="/admin/tag" />

    <v-divider />
    <v-list-item link title="意见反馈" prepend-icon="mdi-help-circle" to="/admin/feedback" />
    <v-list-item link title="接口限流" prepend-icon="mdi-speedometer" to="/admin/rate-limits" />
  </v-navigation-drawer>
</template>
