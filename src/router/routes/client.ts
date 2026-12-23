import ClientLayout from '@/tauri/layout.vue'
import type { RouteRecordRaw } from 'vue-router'

export default {
  path: '/client',
  name: 'ClientComponent',
  meta: {
    requiresAuth: false,
  },
  component: ClientLayout,
  children: [
    {
      path: 'about',
      name: 'clientAbout',
      component: () => import('@/tauri/about.vue'),
      meta: {
        requiresAuth: false,
      },
    },
  ],
} satisfies RouteRecordRaw
