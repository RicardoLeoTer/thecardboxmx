import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { STATUS_LABEL, TYPE_LABEL, money, supabase } from '../lib/supabase'
import { SITE } from '../seo/meta'
import { useAdmin } from './AdminApp'

// Exportación masiva de inventario a otras plataformas de venta
// (products.json genérico o CSV formato Shopify, que aceptan Palmstreet, Whatnot, etc.)

const STATUSES = ['disponible', 'publicado', 'apartado']
const TYPES = ['single', 'graded', 'sealed', 'accessory', 'memorabilia']

const CONDITION_LABEL = {
  NM: 'Near Mint', LP: 'Lightly Played', MP: 'Moderately Played', HP: 'Heavily Played', DMG: 'Damaged',
}

// Campos disponibles para el JSON. La "key" es el nombre que sale en el archivo y se puede renombrar.
const FIELDS = [
  ['sku', 'SKU'],
  ['title', 'Título armado (nombre + número + set + condición)'],
  ['name', 'Nombre tal cual'],
  ['description', 'Descripción'],
  ['price', 'Precio'],
  ['compare_at_price', 'Precio antes (oferta)'],
  ['currency', 'Moneda (MXN)'],
  ['quantity', 'Cantidad'],
  ['type', 'Tipo (single, graded, sealed…)'],
  ['category', 'Categoría'],
  ['set', 'Set / colección'],
  ['set_year', 'Año del set'],
  ['card_number', 'Número de carta'],
  ['pokemon', 'Pokémon / jugador'],
  ['variant', 'Variante'],
  ['language', 'Idioma'],
  ['condition', 'Condición (NM, LP…)'],
  ['condition_label', 'Condición en texto (Near Mint…)'],
  ['grading_company', 'Empresa de gradeo'],
  ['grade', 'Calificación'],
  ['cert_number', 'Número de certificado'],
  ['tags', 'Segmentos / tags'],
  ['image', 'Foto principal'],
  ['images', 'Todas las fotos'],
  ['url', 'Link a la página'],
]
const DEFAULT_ON = ['sku', 'title', 'description', 'price', 'currency', 'quantity', 'type', 'set', 'card_number',
  'language', 'condition', 'grading_company', 'grade', 'cert_number', 'tags', 'images', 'url']

const LS_KEY = 'tcb-export-config-v1'
const loadConfig = () => {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) ?? null } catch { return null }
}

export default function Export() {
  const { categories, tags } = useAdmin()
  const pokemon = categories.find((c) => c.slug === 'pokemon')
  const saved = useMemo(loadConfig, [])

  const [cat, setCat] = useState('')
  const [statuses, setStatuses] = useState(saved?.statuses ?? ['disponible', 'publicado'])
  const [types, setTypes] = useState(saved?.types ?? ['single', 'graded', 'sealed'])
  const [onlyPhotos, setOnlyPhotos] = useState(saved?.onlyPhotos ?? false)
  const [onlyPrice, setOnlyPrice] = useState(saved?.onlyPrice ?? true)
  const [markup, setMarkup] = useState(saved?.markup ?? 0)
  const [rounding, setRounding] = useState(saved?.rounding ?? 'none')
  const [fields, setFields] = useState(saved?.fields ?? DEFAULT_ON)
  const [keys, setKeys] = useState(saved?.keys ?? {})
  const [wrap, setWrap] = useState(saved?.wrap ?? 'array') // 'array' | 'products'
  const [showFields, setShowFields] = useState(false)

  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [excluded, setExcluded] = useState(new Set())

  useEffect(() => { if (!cat && pokemon) setCat(String(pokemon.id)) }, [pokemon, cat])

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ statuses, types, onlyPhotos, onlyPrice, markup, rounding, fields, keys, wrap }))
    } catch { /* sin storage, no pasa nada */ }
  }, [statuses, types, onlyPhotos, onlyPrice, markup, rounding, fields, keys, wrap])

  const load = useCallback(async () => {
    if (!statuses.length || !types.length) { setItems([]); setLoading(false); return }
    setLoading(true)
    const catIds = cat ? [Number(cat), ...categories.filter((c) => c.parent_id === Number(cat)).map((c) => c.id)] : null
    const run = (extra) => {
      let q = supabase
        .from('products')
        .select(`*, product_images(url, sort_order), categories(name, slug), collections(name, year), product_tags(tag_id)${extra}`)
        .in('status', statuses)
        .in('type', types)
        .gt('quantity', 0)
        .order('created_at', { ascending: false })
      if (catIds) q = q.in('category_id', catIds)
      return q
    }
    let { data, error } = await run(', sealed_formats(name)')
    // por si la relación con formatos de sellado no existe en esta base
    if (error && /sealed_formats/.test(error.message)) ({ data, error } = await run(''))
    if (error) alert(error.message)
    setItems(data ?? [])
    setExcluded(new Set())
    setLoading(false)
  }, [cat, statuses, types, categories])

  useEffect(() => { load() }, [load])

  const visible = useMemo(() => items.filter((p) =>
    (!onlyPhotos || p.product_images?.length) && (!onlyPrice || p.price != null)
  ), [items, onlyPhotos, onlyPrice])
  const selected = visible.filter((p) => !excluded.has(p.id))

  const adjust = useCallback((n) => {
    if (n == null) return null
    let v = Number(n) * (1 + Number(markup || 0) / 100)
    if (rounding === 'peso') v = Math.ceil(v)
    else if (rounding === '9') v = Math.ceil((v + 1) / 10) * 10 - 1
    else v = Math.round(v * 100) / 100
    return v
  }, [markup, rounding])

  const toRecord = useCallback((p) => {
    const imgs = [...(p.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((i) => i.url)
    const tagNames = (p.product_tags ?? []).map((x) => tags.find((t) => t.id === x.tag_id)?.name).filter(Boolean)
    const gradeTxt = p.grading_company ? `${p.grading_company} ${p.grade ?? ''}`.trim() : null
    const titleParts = [
      p.name,
      p.card_number && `#${p.card_number.replace(/^#/, '')}`,
      p.collections?.name,
      p.variant,
      gradeTxt ?? (p.type === 'single' && p.condition) ?? null,
      p.language && p.language !== 'EN' ? p.language : null,
    ].filter(Boolean)
    const autoDesc = [
      p.collections?.name && `Set: ${p.collections.name}${p.collections.year ? ` (${p.collections.year})` : ''}`,
      p.card_number && `Número: ${p.card_number}`,
      p.variant && `Variante: ${p.variant}`,
      p.language && `Idioma: ${p.language}`,
      gradeTxt && `Gradeo: ${gradeTxt}${p.cert_number ? ` · Cert #${p.cert_number}` : ''}`,
      !gradeTxt && p.condition && `Condición: ${CONDITION_LABEL[p.condition]} (${p.condition})`,
      p.sealed_formats?.name && `Formato: ${p.sealed_formats.name}`,
    ].filter(Boolean).join('\n')

    return {
      sku: p.sku || `TCB-${p.id.slice(0, 8).toUpperCase()}`,
      title: titleParts.join(' - ').slice(0, 140),
      name: p.name,
      description: [p.description, autoDesc].filter(Boolean).join('\n\n'),
      price: adjust(p.price),
      compare_at_price: adjust(p.compare_at_price),
      currency: 'MXN',
      quantity: p.quantity,
      type: p.type,
      category: p.categories?.name ?? null,
      set: p.collections?.name ?? null,
      set_year: p.collections?.year ?? null,
      card_number: p.card_number,
      pokemon: p.subject,
      variant: p.variant,
      language: p.language,
      condition: p.type === 'graded' ? null : p.condition,
      condition_label: p.type === 'graded' ? null : CONDITION_LABEL[p.condition] ?? null,
      grading_company: p.grading_company,
      grade: p.grade != null ? Number(p.grade) : null,
      cert_number: p.cert_number,
      tags: tagNames,
      image: imgs[0] ?? null,
      images: imgs,
      url: p.slug ? `${SITE}/carta/${p.slug}` : null,
    }
  }, [tags, adjust])

  const buildJson = () => {
    const rows = selected.map((p) => {
      const r = toRecord(p)
      const out = {}
      FIELDS.forEach(([f]) => { if (fields.includes(f)) out[keys[f]?.trim() || f] = r[f] })
      return out
    })
    const payload = wrap === 'products' ? { products: rows } : rows
    return JSON.stringify(payload, null, 2)
  }

  const buildShopifyCsv = () => {
    const head = ['Handle', 'Title', 'Body (HTML)', 'Vendor', 'Type', 'Tags', 'Published', 'Option1 Name', 'Option1 Value',
      'Variant SKU', 'Variant Inventory Qty', 'Variant Price', 'Variant Compare At Price', 'Variant Requires Shipping',
      'Image Src', 'Image Position', 'Status']
    const esc = (v) => {
      const s = v == null ? '' : String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [head.join(',')]
    selected.forEach((p) => {
      const r = toRecord(p)
      const handle = (p.slug || r.sku).toLowerCase()
      const body = r.description.split('\n').filter(Boolean).map((l) => `<p>${l.replace(/</g, '&lt;')}</p>`).join('')
      const tagList = [r.category, r.set, ...r.tags].filter(Boolean).join(', ')
      lines.push([
        handle, r.title, body, 'The Card Box MX', TYPE_LABEL[p.type] ?? p.type, tagList, 'TRUE', 'Title', 'Default Title',
        r.sku, r.quantity, r.price ?? '', r.compare_at_price ?? '', 'TRUE', r.images[0] ?? '', r.images[0] ? 1 : '', 'active',
      ].map(esc).join(','))
      r.images.slice(1).forEach((src, i) => {
        lines.push([handle, '', '', '', '', '', '', '', '', '', '', '', '', '', src, i + 2, ''].map(esc).join(','))
      })
    })
    return lines.join('\n')
  }

  const deliver = async (content, filename, mime) => {
    const blob = new Blob([content], { type: mime })
    const file = new File([blob], filename, { type: mime })
    // En la app del cel (PWA) la descarga directa a veces no abre: se usa el menú de compartir
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone
    if (standalone && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return } catch { /* cancelado */ }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  const copyJson = async () => {
    try { await navigator.clipboard.writeText(buildJson()); alert(`Copiado: ${selected.length} productos`) }
    catch { alert('No se pudo copiar, usa Descargar.') }
  }

  const toggle = (list, setList, v) => setList(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const toggleItem = (id) => {
    const next = new Set(excluded)
    next.has(id) ? next.delete(id) : next.add(id)
    setExcluded(next)
  }
  const preview = useMemo(() => {
    if (!selected.length) return ''
    const r = toRecord(selected[0])
    const out = {}
    FIELDS.forEach(([f]) => { if (fields.includes(f)) out[keys[f]?.trim() || f] = r[f] })
    return JSON.stringify(out, null, 2)
  }, [selected, toRecord, fields, keys])
  const topCats = categories.filter((c) => !c.parent_id)
  const units = selected.reduce((s, p) => s + p.quantity, 0)
  const value = selected.reduce((s, p) => s + (adjust(p.price) ?? 0) * p.quantity, 0)

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Carga masiva</h2>
        <Link className="btn ghost" to="..">← Inventario</Link>
      </div>
      <p className="muted small">Arma el <b>products.json</b> (o CSV estilo Shopify) con todo tu inventario para subirlo de un jalón a otra plataforma.</p>

      <section className="card">
        <h4>1 · Qué exportar</h4>
        <label>Categoría
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Todas</option>
            {topCats.map((c) => (
              <optgroup key={c.id} label={c.name}>
                <option value={c.id}>{c.name} (todo)</option>
                {categories.filter((s) => s.parent_id === c.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="small muted">Estado</div>
        <div className="chips">
          {STATUSES.map((s) => (
            <button key={s} className={`chip ${statuses.includes(s) ? 'on' : ''}`} onClick={() => toggle(statuses, setStatuses, s)}>{STATUS_LABEL[s]}</button>
          ))}
        </div>
        <div className="small muted">Tipo</div>
        <div className="chips">
          {TYPES.map((t) => (
            <button key={t} className={`chip ${types.includes(t) ? 'on' : ''}`} onClick={() => toggle(types, setTypes, t)}>{TYPE_LABEL[t]}</button>
          ))}
        </div>
        <div className="checks">
          <label><input type="checkbox" checked={onlyPrice} onChange={(e) => setOnlyPrice(e.target.checked)} /> Solo con precio</label>
          <label><input type="checkbox" checked={onlyPhotos} onChange={(e) => setOnlyPhotos(e.target.checked)} /> Solo con foto</label>
        </div>
      </section>

      <section className="card">
        <h4>2 · Precio en la plataforma</h4>
        <div className="row">
          <label>Ajuste % (comisión)
            <input type="number" step="0.5" value={markup} onChange={(e) => setMarkup(e.target.value)} />
          </label>
          <label>Redondeo
            <select value={rounding} onChange={(e) => setRounding(e.target.value)}>
              <option value="none">Sin redondeo</option>
              <option value="peso">Al peso hacia arriba</option>
              <option value="9">Terminar en 9 ($349)</option>
            </select>
          </label>
        </div>
        <p className="muted small">Ej. 12 = sube 12% para cubrir la comisión de la plataforma. 0 = mismo precio que la web.</p>
      </section>

      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h4 style={{ margin: 0 }}>3 · Campos del JSON</h4>
          <button className="link" onClick={() => setShowFields(!showFields)}>{showFields ? 'Ocultar' : 'Ajustar'}</button>
        </div>
        {showFields && (
          <>
            <p className="muted small">Palomea lo que pide la plataforma y, si su plantilla usa otros nombres (ej. <code>title</code> → <code>nombre</code>), escríbelo a la derecha.</p>
            <label>Formato del archivo
              <select value={wrap} onChange={(e) => setWrap(e.target.value)}>
                <option value="array">Lista directa: [ {'{…}'}, {'{…}'} ]</option>
                <option value="products">Objeto: {'{ "products": [ … ] }'}</option>
              </select>
            </label>
            <ul className="plain">
              {FIELDS.map(([f, label]) => (
                <li key={f} className="row" style={{ alignItems: 'center' }}>
                  <label style={{ flexDirection: 'row', alignItems: 'center', fontWeight: 500, margin: 0 }}>
                    <input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={fields.includes(f)} onChange={() => toggle(fields, setFields, f)} />
                    <span className="small">{label}</span>
                  </label>
                  <input style={{ maxWidth: 150 }} placeholder={f} value={keys[f] ?? ''} disabled={!fields.includes(f)}
                    onChange={(e) => setKeys({ ...keys, [f]: e.target.value })} />
                </li>
              ))}
            </ul>
            <button className="btn ghost" onClick={() => { setFields(DEFAULT_ON); setKeys({}); setWrap('array') }}>Restablecer</button>
          </>
        )}
        {preview && (
          <details>
            <summary className="small">Ver ejemplo del primer producto</summary>
            <pre style={{ fontSize: 11, overflowX: 'auto', background: 'var(--bg)', padding: 10, borderRadius: 8 }}>{preview}</pre>
          </details>
        )}
      </section>

      <section className="card">
        <h4>4 · Revisar ({selected.length} de {visible.length})</h4>
        <div className="kpis">
          <div className="card kpi"><span>Piezas</span><b>{units}</b></div>
          <div className="card kpi"><span>Valor</span><b>{money(value)}</b></div>
        </div>
        <div className="actions" style={{ marginTop: 0, marginBottom: 10 }}>
          <button className="btn ghost" onClick={() => setExcluded(new Set())}>Todos</button>
          <button className="btn ghost" onClick={() => setExcluded(new Set(visible.map((p) => p.id)))}>Ninguno</button>
        </div>
        {loading ? <p className="muted">Cargando…</p> : visible.length === 0 ? <p className="muted">Nada con esos filtros.</p> : (
          <ul className="list">
            {visible.map((p) => {
              const img = [...(p.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0]
              const on = !excluded.has(p.id)
              return (
                <li key={p.id} className="item-top" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)', opacity: on ? 1 : 0.45, cursor: 'pointer' }}
                  onClick={() => toggleItem(p.id)}>
                  <input type="checkbox" checked={on} readOnly style={{ width: 20, minHeight: 20, marginTop: 30 }} />
                  <div className="thumb" style={{ width: 48, height: 66, flexBasis: 48 }}>{img ? <img src={img.url} alt="" /> : <span>🃏</span>}</div>
                  <div className="item-info">
                    <div className="item-name small">{p.name}</div>
                    <div className="muted small">{[p.collections?.name, p.card_number, p.grading_company ? `${p.grading_company} ${p.grade}` : p.condition].filter(Boolean).join(' · ')}</div>
                    <div className="small">{money(adjust(p.price))}{p.quantity > 1 && ` · x${p.quantity}`}{!img && <span className="muted"> · sin foto</span>}</div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <div className="actions sticky">
        <button className="btn primary" disabled={!selected.length} onClick={() => deliver(buildJson(), 'products.json', 'application/json')}>⬇️ products.json</button>
        <button className="btn" disabled={!selected.length} onClick={() => deliver(buildShopifyCsv(), 'products.csv', 'text/csv')}>CSV (Shopify)</button>
        <button className="btn ghost" disabled={!selected.length} onClick={copyJson}>Copiar</button>
      </div>
    </div>
  )
}
