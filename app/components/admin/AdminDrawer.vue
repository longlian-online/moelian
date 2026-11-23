<script setup lang="ts">
import { useDisplay } from 'vuetify';

const { smAndDown } = useDisplay();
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
  </v-navigation-drawer>
</template>
