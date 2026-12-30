<template lang="pug">
a-tooltip(
  position="tr"
  trigger="hover"
  mini
  :content="$t('ingest.influxdbAbout')"
)
  a-button(
    type="outline"
    size="medium"
    :aria-label="$t('ingest.influxdbAbout')"
    :aria-expanded="visible"
    @click="visible = !visible"
  )
    template(#icon)
      svg.icon-16.brand-color(v-if="!visible")
        use(href="#details")
      icon-close.icon-16(v-else)
a-drawer.ingest(
  v-model:visible="visible"
  placement="right"
  title=""
  width="min(510px, calc(100% - 40px))"
  :footer="false"
)
  .markdown-container.ingest
    SimpleMarkdown(:md="doc")
  | {{ $t('ingest.influxdbDocPrefix') }}
  a(href="https://docs.greptime.com/user-guide/ingest-data/for-iot/influxdb-line-protocol" target="_blank") {{ $t('ingest.influxdbDocLink') }}
</template>

<script lang="ts" setup>
  import doc from '../doc.md?raw'

  const visible = ref(false)
</script>

<style lang="less">
  .arco-drawer-container.ingest {
    .arco-drawer {
      top: 20px;
      border: 1px solid var(--gpt-border-default);
      border-radius: var(--gpt-radius-sm);
      height: calc(100% - 20px - 26px);
      margin-right: 20px;
      box-shadow: 0px 2px 20px 0px var(--box-shadow-color);
      .arco-drawer-header {
        border: none;
        justify-content: flex-end;
        height: 30px;
        padding-right: 14px;
        align-items: flex-end;
      }
    }
    .arco-drawer-body {
      color: var(--gpt-text-primary);
      font-size: var(--gpt-font-md);
      padding: 0 var(--gpt-page-padding-x) var(--gpt-page-padding-x);
      a {
        color: var(--gpt-main-purple);
        font-size: var(--gpt-font-md);
        margin-left: var(--gpt-gap-xs);
      }
    }

    .markdown-container.ingest {
      margin-bottom: var(--gpt-gap-md);
      h3 {
        margin: 0 0 var(--gpt-gap-md);
      }
      pre {
        margin: 0;
        background: var(--gpt-bg-code);
        border-radius: var(--gpt-radius-sm);
        padding: 0 var(--gpt-gap-sm);
        color: var(--gpt-text-primary);
        line-height: 20px;

        code {
          font-size: var(--gpt-font-base);
          white-space: normal;
          line-height: 20px;
        }
      }
      p {
        margin: var(--gpt-gap-md) 0;
        font-size: var(--gpt-font-md);
      }
      code {
        font-size: var(--gpt-font-base);
      }

      ul {
        margin: var(--gpt-gap-md) 0;
      }
      li {
        margin: 0;
        font-size: var(--gpt-font-md);
      }
    }
  }
</style>
