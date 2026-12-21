import { Skeleton } from '../ui'
import { CATEGORY_ORDER, CATEGORY_STYLE, ICONS } from './presentation'

// Node library. Built from the backend catalog; unfinished nodes are visible but cannot be added.
export default function Palette({ catalog, onAdd, open = false, onClose, loading = false }) {
  return (
    <div className="wf-palette" data-open={open} style={{ width: 190, background: 'var(--bg)', borderRight: '1px solid var(--mute)', overflowY: 'auto', padding: '12px 0', flexShrink: 0 }}>
      <div className="wf-pal-head" style={{ padding: '4px 12px 8px', fontSize: 10, color: 'var(--ghost)', fontWeight: 700, letterSpacing: '0.1em', display: 'flex', justifyContent: 'space-between' }}>NODE LIBRARY<button type="button" className="wf-nodes-btn" onClick={onClose} aria-label="Close node library" style={{ border: 0 }}>✕</button></div>
      {loading && (
        <div className="grid gap-3" style={{ padding: '8px 12px' }} aria-label="Loading nodes">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <Skeleton key={i} h={22} />)}
        </div>
      )}
      {CATEGORY_ORDER.map((category) => {
        const items = catalog.filter((n) => n.category === category)
        if (items.length === 0) return null
        const style = CATEGORY_STYLE[category]
        return (
          <div key={category} className="wf-pal-cat">
            <div className="wf-pal-title" style={{ padding: '8px 12px 4px', fontSize: 9, color: 'var(--ghost)', fontWeight: 'bold', letterSpacing: 1 }}>{style.title}</div>
            {items.map((item) => {
              const ready = item.status === 'ready'
              return (
                <div
                  key={item.type}
                  className="wf-pal"
                  title={item.description}
                  draggable={ready}
                  onDragStart={(e) => { e.dataTransfer.setData('nodeType', item.type); e.dataTransfer.effectAllowed = 'move' }}
                  onClick={() => ready && onAdd(item.type)}
                  style={{
                    padding: '7px 12px', fontSize: 11, color: ready ? 'var(--text)' : 'var(--ghost)', cursor: ready ? 'grab' : 'not-allowed',
                    display: 'flex', alignItems: 'center', gap: 8, userSelect: 'none', borderLeft: `2px solid ${ready ? style.color : 'transparent'}`,
                  }}
                >
                  <span style={{ opacity: ready ? 1 : 0.5 }}>{ICONS[item.type] || '⚙️'}</span>
                  <span style={{ flex: 1 }}>{item.label}</span>
                  {!ready && <span style={{ fontSize: 8, border: '1px solid #334155', borderRadius: 0, padding: '1px 5px', color: 'var(--ghost)' }}>SOON</span>}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
