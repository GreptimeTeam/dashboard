import { storeToRefs } from 'pinia'
import { useAppStore } from '@/store'

export default function useThemes() {
  const { isDark } = storeToRefs(useAppStore())
  return { isDark }
}
