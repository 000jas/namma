import { isLocalCapture, localCaptureAPI, localJobs, localAssets, importCapture } from './local-captures.js'
const $ = id => document.getElementById(id)
const base = '/api/captures'
const mb = 1024 ** 2
const types = /\.(jpe?g|png|mp4|mov)$/i
const video = file => /\.(mp4|mov)$/i.test(file.name)
const labels = { uploading: 'Uploading', queued: 'Processing', processing: 'Processing', reconstruction: '3D Reconstruction', completed: 'Completed', failed: 'Failed' }
const urlFor = id => '/?' + new URLSearchParams({ capture: id })
const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value })

export async function captureAPI(path = '', options) {
  const [, id, action] = path.split('/')
  if (isLocalCapture(id)) return localCaptureAPI(id, action, options)
  const response = await fetch(base + path, options)
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || 'Capture storage is unavailable on this server.')
  return data
}

function upload(url, file, progress, policy) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(policy ? 'POST' : 'PUT', policy?.url ?? url)
    xhr.timeout = 20 * 60 * 1000
    xhr.upload.onprogress = event => progress(event.lengthComputable ? Math.round(file.size * event.loaded / event.total) : Math.min(file.size, event.loaded))
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error(xhr.response?.error || 'The file upload failed.'))
    }
    xhr.onerror = xhr.ontimeout = () => reject(new Error('The upload connection was interrupted. Try uploading again.'))
    xhr.responseType = 'json'
    if (policy) {
      const form = new FormData()
      for (const [field, value] of Object.entries(policy.fields)) form.append(field, value)
      form.append('file', file)
      xhr.send(form)
    } else xhr.send(file)
  })
}

const json = (method, value) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })

export function initializeCaptures(captureId) {
  const dialog = $('capture-dialog')
  const form = $('capture-form')
  const list = $('capture-files')
  const meter = $('capture-progress')
  const progress = $('capture-stage')
  const files = []
  let draft
  let sending = false
  let autoOpen
  let timer
  let refreshing = false
  const showError = message => {
    $('capture-error').hidden = !message
    $('capture-error').textContent = message ?? ''
  }
  function renderFiles() {
    list.replaceChildren()
    for (const entry of files) {
      const row = document.createElement('li')
      const preview = document.createElement(video(entry.file) ? 'video' : 'img')
      preview.src = entry.url
      if (preview.tagName === 'VIDEO') {
        preview.muted = true
        preview.preload = 'auto'
      } else preview.alt = ''
      const caption = text('span', entry.file.name)
      caption.append(text('small', `${entry.plan ? 'Floor plan · ' : ''}${(entry.file.size / mb).toFixed(1)} MB`))
      const remove = text('button', 'Remove')
      remove.type = 'button'
      remove.className = 'secondary'
      remove.disabled = Boolean(draft || sending)
      remove.setAttribute('aria-label', `Remove ${entry.file.name}`)
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(entry.url)
        files.splice(files.indexOf(entry), 1)
        renderFiles()
      })
      row.append(preview, caption, remove)
      list.append(row)
    }
  }
  function controls() {
    for (const id of ['capture-name', 'capture-media', 'capture-plan']) $(id).disabled = Boolean(draft || sending)
    $('capture-drop').classList.toggle('locked', Boolean(draft || sending))
    $('capture-submit').disabled = sending
    $('capture-submit').textContent = draft && !sending ? 'Resume upload' : 'Upload and reconstruct'
    $('capture-discard').hidden = !draft || sending
    renderFiles()
  }
  function addFiles(selection, plan = false) {
    if (draft || sending) return
    const warnings = []
    for (const file of selection) {
      const limit = video(file) ? 350 : plan ? 15 : 25
      if (!types.test(file.name) || (plan && video(file)) || file.size < 12 || file.size > limit * mb) {
        warnings.push(`${file.name} must be a supported file under ${limit} MB.`)
        continue
      }
      if (plan) {
        const existing = files.findIndex(entry => entry.plan)
        if (existing !== -1) URL.revokeObjectURL(files.splice(existing, 1)[0].url)
      }
      if (!files.some(entry => entry.file.name === file.name && entry.file.size === file.size && entry.plan === plan)) {
        files.push({ file, plan, url: URL.createObjectURL(file) })
      }
    }
    renderFiles()
    showError(warnings.join(' '))
  }
  const drop = $('capture-drop')
  for (const event of ['dragover', 'dragenter']) drop.addEventListener(event, e => {
    e.preventDefault()
    if (!draft && !sending) drop.classList.add('over')
  })
  drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) drop.classList.remove('over') })
  drop.addEventListener('drop', event => {
    event.preventDefault()
    drop.classList.remove('over')
    addFiles(event.dataTransfer.files)
  })
  $('capture-media').addEventListener('change', event => { addFiles(event.target.files); event.target.value = '' })
  $('capture-plan').addEventListener('change', event => { addFiles(event.target.files, true); event.target.value = '' })

  function renderJobs(jobs) {
    const target = $('capture-jobs')
    target.replaceChildren()
    if (!jobs.length) target.append(text('li', 'No saved captures yet.'))
    for (const job of jobs) {
      const item = document.createElement('li')
      const label = document.createElement('div')
      label.append(text('strong', job.name), text('small', `${labels[job.status]} · ${job.error || job.phase || 'Files pending'}`))
      item.append(label)
      if (job.status === 'completed') {
        const open = text('a', 'Open')
        open.className = 'secondary'
        open.href = urlFor(job.id)
        item.append(open)
      }
      if (job.id !== draft?.id && ['uploading', 'failed', 'completed'].includes(job.status)) {
        const remove = text('button', 'Remove')
        remove.className = 'secondary'
        remove.addEventListener('click', async () => {
          if (job.status === 'completed' && !confirm(`Remove “${job.name}” and its saved locations?`)) return
          remove.disabled = true
          try {
            await captureAPI('/' + job.id, { method: 'DELETE' })
            if (job.id === captureId) location.assign('/')
            else await refresh()
          }
          catch (error) { showError(error.message); remove.disabled = false }
        })
        item.append(remove)
      }
      target.append(item)
    }
  }
  async function refresh() {
    if (refreshing) return
    refreshing = true
    clearTimeout(timer)
    try {
      const { enabled, jobs } = await captureAPI()
      form.hidden = !enabled
      $('capture-availability').hidden = true
      renderJobs([...jobs, ...await localJobs()].sort((a, b) => b.created.localeCompare(a.created)))
      const current = jobs.find(job => job.id === autoOpen)
      if (current) {
        progress.hidden = false
        progress.textContent = `${labels[current.status]}${current.phase ? ' · ' + current.phase : ''}`
        if (current.status === 'completed') location.assign(urlFor(current.id))
        if (current.status === 'failed') { showError(current.error); autoOpen = null }
      }
    } catch (error) {
      $('capture-availability').hidden = false
      $('capture-availability').textContent = 'Server captures are unavailable. You can still train in Colab and import a model below.'
      form.hidden = true
      try { renderJobs(await localJobs()) } catch (storageError) { showError(storageError.message) }
    } finally {
      refreshing = false
      if (dialog.open || autoOpen) timer = setTimeout(refresh, 3000)
    }
  }
  $('captures-open').addEventListener('click', () => { dialog.showModal(); void refresh() })
  $('capture-discard').addEventListener('click', async () => {
    try {
      await captureAPI('/' + draft.id, { method: 'DELETE' })
      draft = null
      controls()
      meter.hidden = progress.hidden = true
      showError()
      void refresh()
    } catch (error) { showError(error.message) }
  })

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (sending) return
    sending = true
    controls()
    showError()
    meter.hidden = progress.hidden = false
    const total = files.reduce((sum, entry) => sum + entry.file.size, 0)
    function update(bytes) {
      const percent = total ? Math.round(bytes / total * 100) : 0
      meter.value = percent
      progress.textContent = `Uploading · ${percent}%`
    }
    update(0)
    try {
      if (!draft) {
        const info = await captureAPI('', json('POST', {
          name: $('capture-name').value,
          files: files.map(({ file, plan }) => ({ name: file.name, size: file.size, plan })),
        }))
        draft = { id: info.id, direct: info.direct, next: 0, sent: 0 }
      }
      while (draft.next < files.length) {
        const file = files[draft.next].file
        const path = `/${draft.id}/files/${draft.next}`
        const policy = draft.direct ? await captureAPI(path, { method: 'POST' }) : undefined
        await upload(base + path, file, loaded => update(draft.sent + loaded), policy)
        draft.sent += file.size
        draft.next++
        update(draft.sent)
      }
      await captureAPI(`/${draft.id}/start`, { method: 'POST' })
      autoOpen = draft.id
      draft = null
      for (const { url } of files.splice(0)) URL.revokeObjectURL(url)
      form.reset()
      meter.hidden = true
      progress.textContent = 'Processing'
      void refresh()
    } catch (error) { showError(error.message) }
    finally { sending = false; controls() }
  })

  $('capture-import').addEventListener('submit', async event => {
    event.preventDefault()
    const button = $('import-submit')
    const status = $('import-status')
    button.disabled = true
    status.hidden = false
    status.textContent = 'Validating and saving model…'
    showError()
    try {
      const id = await importCapture($('import-name').value, $('import-scene').files[0], $('import-cameras').files[0], $('import-plan').files[0])
      location.assign(urlFor(id))
    } catch (error) {
      status.textContent = 'Import failed.'
      showError(error.message)
      button.disabled = false
    }
  })

  if (!captureId) return
  $('sample-link').hidden = false
  $('capture-cameras').href = `${base}/${captureId}/cameras.json`
  $('capture-floor-plan').href = `${base}/${captureId}/floor-plan`
  if (isLocalCapture(captureId)) localAssets(captureId).then(assets => {
    $('capture-cameras').href = assets.cameras
    if (assets.plan) $('capture-floor-plan').href = assets.plan
  }).catch(error => showError(error.message))
  $('calibrate-form').addEventListener('submit', async event => {
    event.preventDefault()
    const input = $('capture-layout').files[0]
    const button = event.currentTarget.querySelector('button')
    const errorMessage = $('calibrate-error')
    errorMessage.hidden = true
    button.disabled = true
    try {
      if (!input || input.size > 240000) throw new Error('Choose a navigation layout JSON under 240 KB.')
      const layout = JSON.parse(await input.text())
      await captureAPI(`/${captureId}/layout`, json('PUT', layout))
      location.reload()
    } catch (error) {
      errorMessage.textContent = error.message
      errorMessage.hidden = false
      button.disabled = false
    }
  })
}
