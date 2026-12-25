window.__ModuleLoader__.load({
  id: 'dsh-shiplog',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'shiplog'
    const TEMPLATES = ['pr', 'release', 'handoff']
    const LOCALES = ['zh', 'en']

    const zh = {
      'menu.generate': '生成 ShipLog',
      'dialog.title': 'ShipLog',
      'dialog.subtitle': '把本次会话整理成可发布的文档',
      'dialog.close': '关闭',
      'dialog.retry': '重试',
      'dialog.loading': '正在读取会话并生成草稿…',
      'dialog.errorTitle': '草稿生成失败',
      'dialog.errorBody': '读取会话时出现错误，请重试。',
      'dialog.template.pr': 'PR 描述',
      'dialog.template.release': '发布说明',
      'dialog.template.handoff': '交接文档',
      'dialog.language': '草稿语言',
      'dialog.prTitle': 'PR 标题',
      'dialog.copyTitle': '复制标题',
      'dialog.editor': 'Markdown 草稿',
      'dialog.copy': '复制 Markdown',
      'dialog.download': '下载 .md',
      'dialog.copied': 'Markdown 已复制',
      'dialog.titleCopied': 'PR 标题已复制',
      'dialog.downloaded': '已开始下载',
      'dialog.copyFailed': '复制失败，请选中文本手动复制',
      'dialog.stats': '已记录 {files} 个文件 · 已识别 {checks} 项检查',
      'dialog.changeWarning': '{count} 条变更记录不可用',
      'dialog.local': '本地生成 · 无额外模型请求',
      'dialog.review': '发布前请核对内容；基础脱敏无法识别所有敏感信息。',
      'dialog.unsavedTitle': '放弃未保存的修改？',
      'dialog.unsavedBody': '关闭后，本次编辑的草稿将丢失。',
      'dialog.keepEditing': '继续编辑',
      'dialog.discard': '放弃修改',
    }
    const en = {
      'menu.generate': 'Generate ShipLog',
      'dialog.title': 'ShipLog',
      'dialog.subtitle': 'Turn this session into publishable documents',
      'dialog.close': 'Close',
      'dialog.retry': 'Retry',
      'dialog.loading': 'Reading the session and preparing drafts…',
      'dialog.errorTitle': 'Could not prepare ShipLog',
      'dialog.errorBody': 'The session could not be read. Try again.',
      'dialog.template.pr': 'PR description',
      'dialog.template.release': 'Release notes',
      'dialog.template.handoff': 'Handoff',
      'dialog.language': 'Draft language',
      'dialog.prTitle': 'PR title',
      'dialog.copyTitle': 'Copy title',
      'dialog.editor': 'Markdown draft',
      'dialog.copy': 'Copy Markdown',
      'dialog.download': 'Download .md',
      'dialog.copied': 'Markdown copied',
      'dialog.titleCopied': 'PR title copied',
      'dialog.downloaded': 'Download started',
      'dialog.copyFailed': 'Copy failed. Select the text and copy it manually.',
      'dialog.stats': '{files} recorded files · {checks} recognized checks',
      'dialog.changeWarning': '{count} change records unavailable',
      'dialog.local': 'Generated locally · No extra model request',
      'dialog.review': 'Review before publishing. Basic redaction does not catch every secret.',
      'dialog.unsavedTitle': 'Discard unsaved changes?',
      'dialog.unsavedBody': 'Your edited drafts will be lost when this dialog closes.',
      'dialog.keepEditing': 'Keep editing',
      'dialog.discard': 'Discard changes',
    }

    function createStore(initial) {
      let snapshot = initial
      const listeners = new Set()
      return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        set(patch) {
          snapshot = { ...snapshot, ...patch }
          for (const listener of [...listeners]) listener()
        },
        clear() { listeners.clear() },
      }
    }

    function validatePayload(value) {
      if (value === null || typeof value !== 'object' || value.schemaVersion !== 1
        || typeof value.sessionId !== 'string' || typeof value.title !== 'string'
        || value.stats === null || typeof value.stats !== 'object'
        || value.documents === null || typeof value.documents !== 'object') {
        throw new Error('Invalid ShipLog response')
      }
      for (const locale of LOCALES) {
        for (const template of TEMPLATES) {
          const document = value.documents?.[locale]?.[template]
          if (document === undefined || typeof document.title !== 'string'
            || typeof document.markdown !== 'string' || typeof document.filename !== 'string') {
            throw new Error('Incomplete ShipLog response')
          }
        }
      }
      return value
    }

    function copyDocuments(documents) {
      return Object.fromEntries(LOCALES.map(locale => [locale,
        Object.fromEntries(TEMPLATES.map(template => [template, { ...documents[locale][template] }])),
      ]))
    }

    function currentDocument(state) {
      return state.drafts?.[state.locale]?.[state.template] ?? null
    }

    class ShipLogController {
      constructor(uiLocale) {
        this.uiLocale = uiLocale
        this.requestSeq = 0
        this.abort = undefined
        this.downloads = new Map()
        this.store = createStore({
          open: false,
          status: 'idle',
          sessionId: null,
          payload: null,
          drafts: null,
          locale: 'en',
          template: 'pr',
          notice: '',
          dirty: false,
          confirmClose: false,
        })
      }

      async open(sessionId) {
        const seq = ++this.requestSeq
        this.abort?.abort()
        const abort = new AbortController()
        this.abort = abort
        this.store.set({
          open: true,
          status: 'loading',
          sessionId,
          payload: null,
          drafts: null,
          locale: this.uiLocale() === 'zh' ? 'zh' : 'en',
          notice: '',
          dirty: false,
          confirmClose: false,
        })
        try {
          const query = new URLSearchParams({ sessionId })
          const response = await fetch(`api/shiplog?${query.toString()}`, { signal: abort.signal })
          if (!response.ok) throw new Error(`ShipLog request failed: HTTP ${String(response.status)}`)
          const payload = validatePayload(await response.json())
          if (seq !== this.requestSeq || abort.signal.aborted) return
          this.store.set({ status: 'ready', payload, drafts: copyDocuments(payload.documents) })
        } catch {
          if (seq !== this.requestSeq || abort.signal.aborted) return
          this.store.set({ status: 'error' })
        } finally {
          if (seq === this.requestSeq) this.abort = undefined
        }
      }

      close() {
        this.requestSeq += 1
        this.abort?.abort()
        this.abort = undefined
        this.store.set({ open: false, status: 'idle', payload: null, drafts: null, notice: '', dirty: false, confirmClose: false })
      }

      requestClose() {
        if (this.store.getSnapshot().dirty) this.store.set({ confirmClose: true })
        else this.close()
      }

      keepEditing() {
        this.store.set({ confirmClose: false })
      }

      retry() {
        const sessionId = this.store.getSnapshot().sessionId
        return sessionId === null ? Promise.resolve() : this.open(sessionId)
      }

      setTemplate(template) {
        if (!TEMPLATES.includes(template)) return
        this.store.set({ template, notice: '' })
      }

      moveTemplate(key) {
        const current = TEMPLATES.indexOf(this.store.getSnapshot().template)
        let next
        if (key === 'ArrowRight') next = (current + 1) % TEMPLATES.length
        else if (key === 'ArrowLeft') next = (current - 1 + TEMPLATES.length) % TEMPLATES.length
        else if (key === 'Home') next = 0
        else if (key === 'End') next = TEMPLATES.length - 1
        else return undefined
        const template = TEMPLATES[next]
        this.setTemplate(template)
        return template
      }

      setLocale(locale) {
        if (!LOCALES.includes(locale)) return
        this.store.set({ locale, notice: '' })
      }

      setNotice(notice) { this.store.set({ notice }) }

      isCurrentCopy(ticket) {
        const state = this.store.getSnapshot()
        return state.open
          && this.requestSeq === ticket.requestSeq
          && state.sessionId === ticket.sessionId
          && state.template === ticket.template
          && state.locale === ticket.locale
          && currentDocument(state) === ticket.document
      }

      scheduleRevoke(url) {
        const timer = setTimeout(() => {
          this.downloads.delete(timer)
          URL.revokeObjectURL(url)
        }, 1500)
        this.downloads.set(timer, url)
      }

      updateCurrent(field, value) {
        const state = this.store.getSnapshot()
        const document = currentDocument(state)
        if (document === null || !['title', 'markdown'].includes(field)) return
        const drafts = {
          ...state.drafts,
          [state.locale]: {
            ...state.drafts[state.locale],
            [state.template]: { ...document, [field]: value },
          },
        }
        this.store.set({ drafts, notice: '', dirty: true })
      }

      dispose() {
        this.requestSeq += 1
        this.abort?.abort()
        this.abort = undefined
        for (const [timer, url] of this.downloads) {
          clearTimeout(timer)
          URL.revokeObjectURL(url)
        }
        this.downloads.clear()
        this.store.clear()
      }
    }

    function ShipLogIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('rect', { x: 4.5, y: 3, width: 15, height: 18, rx: 2.5 }),
      h('path', { d: 'M8 8h8M8 12h5M8 17h3M15 16.5h5m-2-2 2 2-2 2' }))
    }

    function useDialogFocus(open, status, confirmClose, dialogRef, close) {
      React.useEffect(() => {
        if (!open) return undefined
        const previous = document.activeElement
        const dialog = dialogRef.current
        const focusable = () => [...(dialog?.querySelectorAll(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
        ) ?? [])].filter(element => element.getClientRects().length > 0)
        const frame = requestAnimationFrame(() => {
          const preferred = dialog?.querySelector('[data-shiplog-autofocus]')
          ;(preferred ?? focusable()[0] ?? dialog)?.focus()
        })
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopImmediatePropagation()
            close()
            return
          }
          if (event.key !== 'Tab') return
          const items = focusable()
          if (items.length === 0) {
            event.preventDefault()
            dialog?.focus()
            return
          }
          const first = items[0]
          const last = items.at(-1)
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          cancelAnimationFrame(frame)
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous?.isConnected) previous.focus()
        }
      }, [open, dialogRef, close])
      React.useEffect(() => {
        if (!open) return
        const dialog = dialogRef.current
        if (dialog === null || (!confirmClose && dialog.contains(document.activeElement))) return
        const preferred = confirmClose
          ? dialog.querySelector('[data-shiplog-autofocus]')
          : status === 'ready'
            ? dialog.querySelector('textarea')
            : dialog.querySelector('[data-shiplog-autofocus]')
        ;(preferred ?? dialog)?.focus()
      }, [open, status, confirmClose, dialogRef])
    }

    async function copyText(text, root) {
      if (navigator.clipboard?.writeText !== undefined) {
        try {
          await navigator.clipboard.writeText(text)
          return
        } catch {
          // Try the local editor fallback below.
        }
      }
      const previousFocus = document.activeElement
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.readOnly = true
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      root.appendChild(textarea)
      try {
        textarea.select()
        const copied = document.execCommand('copy')
        if (!copied) throw new Error('Clipboard unavailable')
      } finally {
        textarea.remove()
        if (previousFocus?.isConnected) previousFocus.focus()
      }
    }

    function downloadText(filename, text, root, scheduleRevoke) {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      root.appendChild(anchor)
      anchor.click()
      anchor.remove()
      scheduleRevoke(url)
    }

    function Button({ children, onClick, kind = 'outline', disabled = false, autofocus = false, ariaLabel }) {
      return h('button', {
        type: 'button',
        className: `dsh-shiplog-button dsh-shiplog-button-${kind}`,
        onClick, disabled, 'aria-label': ariaLabel,
        'data-shiplog-autofocus': autofocus ? '' : undefined,
      }, children)
    }

    function ShipLogDialog({ controller, t }) {
      const state = React.useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot)
      const dialogRef = React.useRef(null)
      const rootRef = React.useRef(null)
      const close = React.useCallback(() => {
        if (controller.store.getSnapshot().confirmClose) controller.keepEditing()
        else controller.requestClose()
      }, [controller])
      useDialogFocus(state.open, state.status, state.confirmClose, dialogRef, close)
      if (!state.open) return null

      const document = currentDocument(state)
      const noticeKey = {
        copied: 'dialog.copied', titleCopied: 'dialog.titleCopied', downloaded: 'dialog.downloaded',
        copyFailed: 'dialog.copyFailed',
      }[state.notice]
      const copy = async title => {
        if (document === null) return
        const ticket = {
          requestSeq: controller.requestSeq,
          sessionId: state.sessionId,
          template: state.template,
          locale: state.locale,
          document,
        }
        try {
          await copyText(title ? document.title : document.markdown, rootRef.current)
          if (controller.isCurrentCopy(ticket)) controller.setNotice(title ? 'titleCopied' : 'copied')
        } catch {
          if (controller.isCurrentCopy(ticket)) controller.setNotice('copyFailed')
        }
      }
      const download = () => {
        if (document === null) return
        const title = document.title.trim() || (state.locale === 'zh' ? '未命名 PR' : 'Untitled pull request')
        const markdown = state.template === 'pr' ? `# ${title}\n\n${document.markdown}` : document.markdown
        downloadText(document.filename, markdown, rootRef.current, url => controller.scheduleRevoke(url))
        controller.setNotice('downloaded')
      }

      let content
      if (state.confirmClose) {
        content = h('div', { className: 'dsh-shiplog-centered', role: 'alert' },
          h('strong', null, t('dialog.unsavedTitle')),
          h('span', null, t('dialog.unsavedBody')))
      } else if (state.status === 'loading') {
        content = h('div', { className: 'dsh-shiplog-centered', role: 'status' },
          h('span', { className: 'dsh-shiplog-spinner', 'aria-hidden': true }),
          h('span', null, t('dialog.loading')))
      } else if (state.status === 'error') {
        content = h('div', { className: 'dsh-shiplog-centered', role: 'alert' },
          h('strong', null, t('dialog.errorTitle')),
          h('span', null, t('dialog.errorBody')),
          h(Button, { onClick: () => controller.retry(), kind: 'primary', autofocus: true }, t('dialog.retry')))
      } else if (state.status === 'ready' && document !== null) {
        const missingChanges = Math.max(
          state.payload.stats.changeReadFailures ?? 0,
          (state.payload.stats.changeEvents ?? 0) - (state.payload.stats.changeRecords ?? 0),
        )
        const onTemplateKeyDown = event => {
          const template = controller.moveTemplate(event.key)
          if (template === undefined) return
          event.preventDefault()
          dialogRef.current?.querySelector(`[data-shiplog-template="${template}"]`)?.focus()
        }
        content = h(React.Fragment, null,
          h('div', { className: 'dsh-shiplog-meta' },
            h('span', null, t('dialog.stats', {
              files: state.payload.stats.files,
              checks: state.payload.stats.checks,
            })),
            h('span', null, t('dialog.local')),
            missingChanges > 0 && h('span', { className: 'dsh-shiplog-change-warning' },
              t('dialog.changeWarning', { count: missingChanges }))),
          h('div', { className: 'dsh-shiplog-tabs', role: 'tablist', 'aria-label': 'ShipLog', onKeyDown: onTemplateKeyDown },
            TEMPLATES.map(template => h('button', {
              key: template,
              type: 'button',
              role: 'tab',
              id: `dsh-shiplog-tab-${template}`,
              'aria-selected': state.template === template,
              'aria-controls': 'dsh-shiplog-editor-panel',
              'data-shiplog-template': template,
              tabIndex: state.template === template ? 0 : -1,
              className: 'dsh-shiplog-tab',
              onClick: () => controller.setTemplate(template),
            }, t(`dialog.template.${template}`)))),
          h('div', { className: 'dsh-shiplog-editor-toolbar' },
            state.template === 'pr'
              ? h('div', { className: 'dsh-shiplog-title-field' },
                h('label', { htmlFor: 'dsh-shiplog-pr-title' }, t('dialog.prTitle')),
                h('span', { className: 'dsh-shiplog-title-input-row' },
                  h('input', {
                    id: 'dsh-shiplog-pr-title',
                    value: document.title,
                    maxLength: 200,
                    onChange: event => controller.updateCurrent('title', event.target.value),
                  }),
                  h(Button, { onClick: () => copy(true), kind: 'ghost' }, t('dialog.copyTitle'))))
              : h('span', { className: 'dsh-shiplog-document-title' }, document.title),
            h('div', { className: 'dsh-shiplog-language', role: 'group', 'aria-label': t('dialog.language') },
              LOCALES.map(locale => h('button', {
                key: locale,
                type: 'button',
                'aria-pressed': state.locale === locale,
                onClick: () => controller.setLocale(locale),
              }, locale === 'zh' ? '中文' : 'English')))),
          h('div', {
            id: 'dsh-shiplog-editor-panel', role: 'tabpanel',
            'aria-labelledby': `dsh-shiplog-tab-${state.template}`,
          },
          h('textarea', {
            className: 'dsh-shiplog-editor',
            'aria-label': t('dialog.editor'),
            value: document.markdown,
            onChange: event => controller.updateCurrent('markdown', event.target.value),
            spellCheck: false,
          })),
          h('p', { className: 'dsh-shiplog-review' }, t('dialog.review')))
      }

      return h('div', { className: 'dsh-shiplog-root', ref: rootRef, role: 'presentation' },
        h('style', null, STYLES),
        h('div', { className: 'dsh-shiplog-mask', 'aria-hidden': true, onMouseDown: close }),
        h('section', {
          ref: dialogRef,
          className: 'dsh-shiplog-dialog',
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': 'dsh-shiplog-heading',
          'aria-describedby': 'dsh-shiplog-subtitle',
          'data-shortcut-modal': '',
          tabIndex: -1,
        },
        h('header', { className: 'dsh-shiplog-header' },
          h('div', null,
            h('h2', { id: 'dsh-shiplog-heading' }, t('dialog.title')),
            h('p', { id: 'dsh-shiplog-subtitle' }, t('dialog.subtitle'))),
          h('button', {
            type: 'button', className: 'dsh-shiplog-close',
            'aria-label': state.confirmClose ? t('dialog.keepEditing') : t('dialog.close'), onClick: close,
          }, '×')),
        h('div', { className: 'dsh-shiplog-body' }, content),
        state.confirmClose
          ? h('footer', { className: 'dsh-shiplog-footer dsh-shiplog-confirm-footer' },
            h('span', null),
            h('div', { className: 'dsh-shiplog-actions' },
              h(Button, { onClick: () => controller.keepEditing(), kind: 'primary', autofocus: true }, t('dialog.keepEditing')),
              h(Button, { onClick: () => controller.close(), kind: 'danger' }, t('dialog.discard'))))
          : state.status === 'ready' && document !== null && h('footer', { className: 'dsh-shiplog-footer' },
            h('span', { className: 'dsh-shiplog-notice', role: 'status' }, noticeKey ? t(noticeKey) : ''),
            h('div', { className: 'dsh-shiplog-actions' },
              h(Button, { onClick: () => copy(false), kind: 'primary' }, t('dialog.copy')),
              h(Button, { onClick: download }, t('dialog.download')),
              h(Button, { onClick: close, kind: 'ghost' }, t('dialog.close'))))))
    }

    const STYLES = `
      .dsh-shiplog-root { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px; pointer-events: auto; }
      .dsh-shiplog-mask { position: absolute; inset: var(--dsh-frame-chrome-top, 0px) 0 0; background: var(--dsw-alias-bg-mask-1); backdrop-filter: var(--dsw-mask-blur); }
      .dsh-shiplog-dialog { position: relative; display: flex; flex-direction: column; width: min(860px, 100%); max-height: 100%; min-height: 0; overflow: hidden; border: 0; border-radius: var(--dsw-radius-panel); background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent); color: var(--dsw-alias-label-primary); outline: none; }
      .dsh-shiplog-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 22px 24px 14px; }
      .dsh-shiplog-header h2 { margin: 0; font-size: 17px; line-height: 26px; font-weight: 600; }
      .dsh-shiplog-header p { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; }
      .dsh-shiplog-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0 0 2px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 22px; cursor: pointer; }
      .dsh-shiplog-body { display: flex; flex-direction: column; gap: 14px; min-height: 0; padding: 0 24px 20px; overflow: auto; }
      .dsh-shiplog-centered { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 220px; color: var(--dsw-alias-label-secondary); text-align: center; font-size: 13px; line-height: 22px; }
      .dsh-shiplog-centered strong { color: var(--dsw-alias-label-primary); font-size: 15px; }
      .dsh-shiplog-spinner { width: 22px; height: 22px; box-sizing: border-box; border: 2px solid var(--dsw-alias-border-l3); border-top-color: var(--dsw-alias-state-business-primary); border-radius: 50%; animation: dsh-shiplog-spin 800ms linear infinite; }
      .dsh-shiplog-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 16px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
      .dsh-shiplog-change-warning { flex-basis: 100%; color: var(--dsw-alias-state-warn-primary); }
      .dsh-shiplog-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px; padding: 3px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-module-platform); }
      .dsh-shiplog-tab { min-width: 0; height: 32px; padding: 0 10px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; }
      .dsh-shiplog-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3); color: var(--dsw-alias-label-primary); font-weight: 500; }
      .dsh-shiplog-editor-toolbar { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
      .dsh-shiplog-title-field { display: flex; flex: 1 1 420px; flex-direction: column; gap: 5px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .dsh-shiplog-title-input-row { display: flex; align-items: center; gap: 6px; }
      .dsh-shiplog-title-input-row input { flex: 1; min-width: 0; height: 34px; box-sizing: border-box; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; }
      .dsh-shiplog-document-title { flex: 1 1 420px; min-width: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-shiplog-language { display: flex; flex: none; gap: 3px; padding: 3px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }
      .dsh-shiplog-language button { height: 28px; padding: 0 10px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; }
      .dsh-shiplog-language button[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
      .dsh-shiplog-editor { box-sizing: border-box; width: 100%; min-height: 320px; max-height: 48vh; padding: 14px; resize: vertical; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: var(--dsh-font-family-code, monospace); font-size: 13px; line-height: 1.65; tab-size: 2; }
      .dsh-shiplog-review { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
      .dsh-shiplog-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 24px 20px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
      .dsh-shiplog-actions { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
      .dsh-shiplog-notice { min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
      .dsh-shiplog-button { display: inline-flex; align-items: center; justify-content: center; min-height: 32px; padding: 0 12px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
      .dsh-shiplog-button-outline { box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3); }
      .dsh-shiplog-button-primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
      .dsh-shiplog-button-ghost { color: var(--dsw-alias-label-secondary); }
      .dsh-shiplog-button-danger { box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
      .dsh-shiplog-button:disabled { cursor: not-allowed; opacity: 0.4; }
      .dsh-shiplog-close:hover, .dsh-shiplog-button-ghost:hover, .dsh-shiplog-button-outline:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .dsh-shiplog-button-primary:hover { background: var(--dsw-alias-button-primary-hover); }
      .dsh-shiplog-button-danger:hover { background: var(--dsw-alias-interactive-bg-hover-danger); }
      .dsh-shiplog-tab:hover, .dsh-shiplog-language button:hover { color: var(--dsw-alias-label-primary); }
      .dsh-shiplog-root button:focus-visible, .dsh-shiplog-root input:focus-visible, .dsh-shiplog-root textarea:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
      @keyframes dsh-shiplog-spin { to { transform: rotate(360deg); } }
      @media (max-width: 600px) {
        .dsh-shiplog-root { padding: 12px; }
        .dsh-shiplog-header { padding: 18px 16px 12px; }
        .dsh-shiplog-body { padding: 0 16px 16px; }
        .dsh-shiplog-footer { align-items: flex-end; padding: 12px 16px 16px; }
        .dsh-shiplog-actions { gap: 6px; }
        .dsh-shiplog-editor { min-height: 260px; }
        .dsh-shiplog-document-title { flex-basis: 100%; }
      }
      @media (prefers-reduced-motion: reduce) { .dsh-shiplog-spinner { animation: none; } }
    `

    return {
      inject: ['slots', 'locale', 'contextMenus'],
      apply(ctx) {
        const controller = new ShipLogController(() => ctx.locale.getLocale().active)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'shiplog: dictionaries')
        ctx.effect(() => () => controller.dispose(), 'shiplog: controller')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon', key: 'shiplog.generate',
        }, ShipLogIcon))
        ctx.effect(() => ctx.contextMenus.register({
          id: 'shiplog.generate',
          target: 'sessionHeader',
          order: 150,
          observe: () => [ctx.locale],
          resolve: ({ sessionId }) => [{
            id: 'generate',
            label: t('menu.generate'),
            icon: { key: 'shiplog.generate' },
            run: () => controller.open(sessionId),
          }],
        }), 'shiplog: Session menu')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'shiplog',
          locale: NS,
          inject: () => ({ controller }),
        }, ShipLogDialog))
      },
    }
  },
})
