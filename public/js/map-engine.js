// Web Mercator (EPSG:3857) Slippy Tile + Offline CAD Grid + Interactive SVG FTTH Vector Map Engine
// Supports: node dragging, cable vertex editing (move / midpoint insert / right-click delete),
// smart non-overlapping label decluttering, magnetic node snapping, and street auto-routing.

const SVG_NS = 'http://www.w3.org/2000/svg';

const BASEMAP_URLS = {
  // Use free OSM tiles styled with crisp CSS dark-map inversion so Dark mode never shows Carto API-key watermarks
  dark: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  satellite: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  cad: null,
};

const NODE_STYLE = {
  OLT: { color: '#ef4444', r: 10, shape: 'hex', label: 'OLT' },
  ODC: { color: '#f97316', r: 9, shape: 'square', label: 'ODC' },
  CLOSURE: { color: '#a855f7', r: 8, shape: 'diamond', label: 'JC' },
  ODP: { color: '#22c55e', r: 8, shape: 'rounded', label: 'ODP' },
  POLE: { color: '#cbd5e1', r: 5.5, shape: 'circle', label: 'T' },
  MANHOLE: { color: '#06b6d4', r: 7, shape: 'manhole', label: 'MH' },
  ONT: { color: '#38bdf8', r: 6.5, shape: 'house', label: 'ONT' },
};

const CABLE_STYLE = {
  DUCT: { color: '#f59e0b', width: 7, dash: '8 5', opacity: 0.42 },
  FEEDER: { color: '#ef4444', width: 4, dash: '', opacity: 0.95 },
  DISTRIBUTION: { color: '#38bdf8', width: 2.8, dash: '', opacity: 0.95 },
  DROP: { color: '#22c55e', width: 1.9, dash: '5 3', opacity: 0.9 },
};

export function haversineMeters(a, b) {
  const R = 6371008.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function polylineLengthMeters(coords) {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) sum += haversineMeters(coords[i - 1], coords[i]);
  return Math.round(sum * 100) / 100;
}

export class FtthMapEngine {
  constructor({ viewportEl, tileLayerEl, gridLayerEl, vectorLayerEl, callbacks }) {
    this.viewport = viewportEl;
    this.tileLayer = tileLayerEl;
    this.gridLayer = gridLayerEl;
    this.vectorLayer = vectorLayerEl;
    this.cb = callbacks;

    this.center = [106.8142, -6.2608];
    this.zoom = 16.6;
    this.basemap = 'dark';
    this.autoRoute = false;
    this.layers = {
      DUCT: true,
      FEEDER: true,
      DISTRIBUTION: true,
      DROP: true,
      FACILITIES: true,
      EQUIPMENT: true,
      LABELS: true,
    };

    this.project = null;
    this.tool = 'select';
    this.selection = null;
    this.tracedCircuit = null;
    this.otdrFault = null;
    this.nocAnalysis = null;
    this.gpsCoord = null;
    this.coverageResult = null;

    this.isPanning = false;
    this.panStart = null;
    this.dragNode = null;
    this.dragVertex = null; // { cable, index, moved }
    this.draftCable = null;
    this.measureCoords = [];
    this.mousePx = null;
    this.snapNode = null;
    this._routingBusy = false;

    this._tileCache = new Map();
    this._rafFull = null;
    this._rafVec = null;
    this._lastGridSize = '';
    this._bindEvents();
  }

  // 60fps requestAnimationFrame schedulers to prevent jank/lag during pan, zoom, drag, or hover
  scheduleRender() {
    if (this._rafFull) return;
    this._rafFull = requestAnimationFrame(() => {
      this._rafFull = null;
      this.render();
    });
  }

  scheduleVectorRender() {
    if (this._rafVec || this._rafFull) return;
    this._rafVec = requestAnimationFrame(() => {
      this._rafVec = null;
      this.renderVectors();
    });
  }

  setProject(project, { fit = false } = {}) {
    this.project = project;
    if (fit) this.fitBounds();
    else this.render();
  }

  setTool(tool) {
    this.tool = tool;
    this.draftCable = null;
    this.measureCoords = [];
    this.snapNode = null;
    this.viewport.classList.toggle('is-drawing', tool !== 'select');
    this.render();
  }

  setAutoRoute(enabled) {
    this.autoRoute = Boolean(enabled);
  }

  setSelection(selection) {
    this.selection = selection;
    this.renderVectors();
  }

  setBasemap(name) {
    this.basemap = name;
    this._tileCache.clear();
    this.tileLayer.innerHTML = '';
    this.render();
  }

  setLayerVisible(layer, visible) {
    this.layers[layer] = visible;
    this.renderVectors();
  }

  setTracedCircuit(circuit) {
    this.tracedCircuit = circuit;
    this.renderVectors();
  }

  setOtdrFault(fault) {
    this.otdrFault = fault;
    if (fault?.coord) {
      this.center = [...fault.coord];
      this.zoom = Math.max(this.zoom, 17.2);
      this.render();
    } else {
      this.renderVectors();
    }
  }

  setNocAnalysis(analysis) {
    this.nocAnalysis = analysis;
    this.renderVectors();
  }

  setGpsCoord(coord, { pan = false } = {}) {
    this.gpsCoord = coord;
    if (pan && coord) {
      this.center = [...coord];
      this.zoom = Math.max(this.zoom, 17.2);
      this.render();
    } else {
      this.renderVectors();
    }
  }

  setCoverageResult(result) {
    this.coverageResult = result;
    if (result?.targetCoord) {
      this.center = [...result.targetCoord];
      this.zoom = Math.max(this.zoom, 16.8);
      this.render();
    } else {
      this.renderVectors();
    }
  }

  panTo(coord, minZoom = null) {
    this.center = [...coord];
    if (minZoom !== null) this.zoom = Math.max(this.zoom, minZoom);
    this.render();
  }

  zoomBy(delta, pivotPx = null) {
    const prevZoom = this.zoom;
    const nextZoom = Math.max(4, Math.min(20, prevZoom + delta));
    if (nextZoom === prevZoom) return;
    if (pivotPx) {
      const before = this.screenToLngLat(pivotPx[0], pivotPx[1]);
      this.zoom = nextZoom;
      const after = this.screenToLngLat(pivotPx[0], pivotPx[1]);
      this.center = [this.center[0] + (before[0] - after[0]), this.center[1] + (before[1] - after[1])];
    } else {
      this.zoom = nextZoom;
    }
    this.scheduleRender();
  }

  fitBounds() {
    const pts = [];
    for (const n of this.project?.nodes || []) pts.push(n.coord);
    for (const c of this.project?.cables || []) {
      for (const pt of c.coords || []) pts.push(pt);
    }
    if (pts.length === 0) {
      this.render();
      return;
    }
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lng, lat] of pts) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    this.center = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
    const rect = this.viewport.getBoundingClientRect();
    const w = Math.max(300, rect.width - 120);
    const h = Math.max(240, rect.height - 120);
    const spanLng = Math.max(0.0006, maxLng - minLng);
    const spanLat = Math.max(0.0006, maxLat - minLat);
    const zLng = Math.log2((w * 360) / (spanLng * 256));
    const zLat = Math.log2((h * 180) / (spanLat * 256));
    this.zoom = Math.max(5, Math.min(18.2, Math.min(zLng, zLat)));
    this.render();
  }

  // Export clean standalone SVG markup for Engineering Print Sheet (PDF)
  exportVectorSnapshotSvg() {
    const rect = this.viewport.getBoundingClientRect();
    const w = Math.max(640, Math.round(rect.width || 900));
    const h = Math.max(380, Math.round(rect.height || 500));
    const gridInner = this.gridLayer.innerHTML;
    const vecInner = this.vectorLayer.innerHTML;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" style="background:#0b111b;font-family:monospace;">
      <style>
        .svg-label{font-family:ui-monospace,Menlo,monospace;font-size:10.5px;font-weight:700;fill:#f8fafc;paint-order:stroke;stroke:#090e17;stroke-width:3px;}
        .trace-glow{fill:none;stroke:rgba(34,211,238,0.3);stroke-width:10;}
        .trace-beam{fill:none;stroke:#22d3ee;stroke-width:4;stroke-dasharray:10 6;}
      </style>
      <g opacity="0.7">${gridInner}</g>
      <g>${vecInner}</g>
      <g transform="translate(${w - 48}, 38)">
        <circle cx="0" cy="0" r="20" fill="rgba(15,23,42,0.85)" stroke="#94a3b8" stroke-width="1.2"/>
        <polygon points="0,-14 5,4 0,0 -5,4" fill="#ef4444"/>
        <text x="0" y="15" text-anchor="middle" fill="#f8fafc" font-size="10" font-weight="700">N</text>
      </g>
    </svg>`;
  }

  lngLatToWorld([lng, lat], z = this.zoom) {
    const worldSize = 256 * Math.pow(2, z);
    const x = ((lng + 180) / 360) * worldSize;
    const sinLat = Math.max(-0.9999, Math.min(0.9999, Math.sin((lat * Math.PI) / 180)));
    const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
    return [x, y];
  }

  worldToLngLat([x, y], z = this.zoom) {
    const worldSize = 256 * Math.pow(2, z);
    const lng = (x / worldSize) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / worldSize;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return [lng, lat];
  }

  lngLatToScreen(coord) {
    const rect = this.viewport.getBoundingClientRect();
    const [cx, cy] = this.lngLatToWorld(this.center);
    const [wx, wy] = this.lngLatToWorld(coord);
    return [wx - cx + rect.width / 2, wy - cy + rect.height / 2];
  }

  screenToLngLat(px, py) {
    const rect = this.viewport.getBoundingClientRect();
    const [cx, cy] = this.lngLatToWorld(this.center);
    return this.worldToLngLat([px - rect.width / 2 + cx, py - rect.height / 2 + cy]);
  }

  findSnapNode(px, py, maxDistPx = 22) {
    if (!this.project?.nodes) return null;
    let best = null;
    let bestD = maxDistPx;
    for (const n of this.project.nodes) {
      const [nx, ny] = this.lngLatToScreen(n.coord);
      const d = Math.hypot(nx - px, ny - py);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  metersPerPixel() {
    const latRad = (this.center[1] * Math.PI) / 180;
    return (156543.03392 * Math.cos(latRad)) / Math.pow(2, this.zoom);
  }

  render() {
    this.renderTiles();
    this.renderCadGrid();
    this.renderVectors();
    this._emitViewportStats();
  }

  renderTiles() {
    this.tileLayer.classList.toggle('is-dark-tiles', this.basemap === 'dark');
    const urlFn = BASEMAP_URLS[this.basemap];
    if (!urlFn) {
      this.tileLayer.innerHTML = '';
      this._tileCache.clear();
      return;
    }

    const rect = this.viewport.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const tz = Math.max(2, Math.min(19, Math.round(this.zoom)));
    const scale = Math.pow(2, this.zoom - tz);
    const tileSize = 256 * scale;
    const [cx, cy] = this.lngLatToWorld(this.center, tz);
    const screenCx = cx * scale;
    const screenCy = cy * scale;

    const minTx = Math.floor((screenCx - rect.width / 2) / tileSize);
    const maxTx = Math.floor((screenCx + rect.width / 2) / tileSize);
    const minTy = Math.floor((screenCy - rect.height / 2) / tileSize);
    const maxTy = Math.floor((screenCy + rect.height / 2) / tileSize);
    const maxTileIdx = Math.pow(2, tz);

    const visibleKeys = new Set();
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        if (ty < 0 || ty >= maxTileIdx) continue;
        const wrappedX = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
        const key = `${this.basemap}:${tz}:${wrappedX}:${ty}`;
        visibleKeys.add(key);

        let img = this._tileCache.get(key);
        if (!img) {
          img = document.createElement('img');
          img.className = 'map-tile';
          img.alt = '';
          img.draggable = false;
          img.src = urlFn(tz, wrappedX, ty);
          img.onerror = () => { img.style.display = 'none'; };
          this._tileCache.set(key, img);
          this.tileLayer.appendChild(img);
        }
        const left = tx * tileSize - screenCx + rect.width / 2;
        const top = ty * tileSize - screenCy + rect.height / 2;
        img.style.width = `${Math.ceil(tileSize) + 1}px`;
        img.style.height = `${Math.ceil(tileSize) + 1}px`;
        img.style.transform = `translate3d(${Math.floor(left)}px, ${Math.floor(top)}px, 0)`;
      }
    }

    for (const [key, img] of this._tileCache.entries()) {
      if (!visibleKeys.has(key)) {
        img.remove();
        this._tileCache.delete(key);
      }
    }
  }

  renderCadGrid() {
    const rect = this.viewport.getBoundingClientRect();
    const sig = `${Math.round(rect.width)}x${Math.round(rect.height)}:${this.basemap}`;
    if (sig === this._lastGridSize) return; // Skip redundant DOM rebuilds during smooth pan/zoom
    this._lastGridSize = sig;

    const g = this.gridLayer;
    g.innerHTML = '';
    if (rect.width === 0 || rect.height === 0) return;
    if (this.basemap !== 'cad') return; // Only draw CAD grid in CAD mode for maximum pan/zoom FPS

    const step = 48;
    const pathMinor = [];
    const pathMajor = [];

    for (let x = 0; x < rect.width; x += step) {
      (Math.round(x / step) % 4 === 0 ? pathMajor : pathMinor).push(`M ${x} 0 V ${rect.height}`);
    }
    for (let y = 0; y < rect.height; y += step) {
      (Math.round(y / step) % 4 === 0 ? pathMajor : pathMinor).push(`M 0 ${y} H ${rect.width}`);
    }

    g.append(
      svgEl('path', { d: pathMinor.join(' '), stroke: 'var(--grid-minor)', 'stroke-width': 1 }),
      svgEl('path', { d: pathMajor.join(' '), stroke: 'var(--grid-major)', 'stroke-width': 1 }),
    );
  }

  renderVectors() {
    const svg = this.vectorLayer;
    svg.innerHTML = '';
    if (!this.project) return;

    const labelCandidates = [];
    const cableOrder = ['DUCT', 'FEEDER', 'DISTRIBUTION', 'DROP'];
    const cables = [...(this.project.cables || [])].sort(
      (a, b) => cableOrder.indexOf(a.type) - cableOrder.indexOf(b.type),
    );

    // 1. Render Cables & Ducts
    for (const cable of cables) {
      if (!this.layers[cable.type]) continue;
      if (!cable.coords || cable.coords.length < 2) continue;
      const pts = cable.coords.map((c) => this.lngLatToScreen(c));
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
      const st = CABLE_STYLE[cable.type] || CABLE_STYLE.DISTRIBUTION;
      const isSelected = this.selection?.kind === 'cable' && this.selection.id === cable.id;

      const group = svgEl('g');
      if (isSelected) {
        group.append(
          svgEl('path', {
            d,
            fill: 'none',
            stroke: '#ffffff',
            'stroke-width': st.width + 4,
            opacity: 0.45,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        );
      }

      const dash = cable.installMode === 'UNDERGROUND' && cable.type !== 'DUCT' ? '10 4' : st.dash;
      group.append(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: st.color,
          'stroke-width': st.width,
          opacity: st.opacity,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          ...(dash ? { 'stroke-dasharray': dash } : {}),
        }),
      );

      const hit = svgEl('path', { d, class: 'cable-hit' });
      hit.addEventListener('click', (e) => {
        if (this.tool !== 'select') return;
        e.stopPropagation();
        this.cb.onSelect({ kind: 'cable', id: cable.id });
      });
      group.append(hit);

      if (this.layers.LABELS) {
        const midIdx = Math.floor(pts.length / 2);
        const pA = pts[midIdx - 1];
        const pB = pts[midIdx];
        const mx = (pA[0] + pB[0]) / 2;
        const my = (pA[1] + pB[1]) / 2 + (cable.type === 'DUCT' ? 14 : -8);
        const lenM = Math.round(polylineLengthMeters(cable.coords));
        const tag = cable.type === 'DUCT' ? `${cable.code} (${cable.cores}W·${lenM}m)` : `${cable.cores}F · ${lenM}m`;
        labelCandidates.push({ x: mx, y: my, text: tag, priority: isSelected ? 100 : cable.type === 'DUCT' ? 20 : 35 });
      }
      svg.append(group);
    }

    // 2. Render Traced Circuit Glowing Optical Path
    if (this.tracedCircuit?.segments?.length) {
      for (const seg of this.tracedCircuit.segments) {
        if (!seg.coords || seg.coords.length < 2) continue;
        const pts = seg.coords.map((c) => this.lngLatToScreen(c));
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
        svg.append(svgEl('path', { d, class: 'trace-glow' }));
        svg.append(svgEl('path', { d, class: 'trace-beam' }));
      }
    }

    // 3. Render Nodes (Facilities & Equipment)
    for (const node of this.project.nodes || []) {
      const isFacility = node.type === 'POLE' || node.type === 'MANHOLE';
      if (isFacility && !this.layers.FACILITIES) continue;
      if (!isFacility && !this.layers.EQUIPMENT) continue;

      const [x, y] = this.lngLatToScreen(node.coord);
      const st = NODE_STYLE[node.type] || NODE_STYLE.POLE;
      const isSelected = this.selection?.kind === 'node' && this.selection.id === node.id;
      const isTraced = this.tracedCircuit?.nodeIds?.includes(node.id);

      const g = svgEl('g', { class: 'node-group', transform: `translate(${x.toFixed(1)}, ${y.toFixed(1)})` });

      if (isSelected || isTraced) {
        g.append(
          svgEl('circle', {
            cx: 0,
            cy: 0,
            r: st.r + 6,
            fill: 'none',
            stroke: isSelected ? '#ffffff' : '#22d3ee',
            'stroke-width': 2.2,
            'stroke-dasharray': isSelected ? '' : '4 3',
          }),
        );
      }

      g.append(buildNodeShape(st));

      if (this.layers.LABELS) {
        const prio = isSelected ? 110 : node.type === 'OLT' ? 95 : isFacility ? 30 : 75;
        labelCandidates.push({ x, y: y - (st.r + 6), text: node.code, priority: prio });
      }

      g.addEventListener('pointerdown', (e) => {
        if (this.tool !== 'select' || e.button !== 0) return;
        e.stopPropagation();
        this.dragNode = {
          node,
          startPx: [e.clientX, e.clientY],
          origCoord: [...node.coord],
          moved: false,
        };
      });

      g.addEventListener('click', (e) => {
        if (this.tool === 'select') {
          e.stopPropagation();
          this.cb.onSelect({ kind: 'node', id: node.id });
        }
      });

      svg.append(g);
    }

    // 4. Interactive Cable Vertex & Midpoint Handles (when a cable is selected in select mode)
    if (this.tool === 'select' && this.selection?.kind === 'cable') {
      const cable = (this.project.cables || []).find((c) => c.id === this.selection.id);
      if (cable && cable.coords?.length >= 2) {
        const pts = cable.coords.map((c) => this.lngLatToScreen(c));

        // Midpoint (+) insert handles
        for (let i = 0; i < pts.length - 1; i++) {
          const mx = (pts[i][0] + pts[i + 1][0]) / 2;
          const my = (pts[i][1] + pts[i + 1][1]) / 2;
          if (Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) < 24) continue;
          const mid = svgEl('circle', { cx: mx, cy: my, r: 4.5, class: 'midpoint-handle' });
          mid.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            const newCoord = [
              (cable.coords[i][0] + cable.coords[i + 1][0]) / 2,
              (cable.coords[i][1] + cable.coords[i + 1][1]) / 2,
            ];
            cable.coords.splice(i + 1, 0, newCoord);
            this.dragVertex = { cable, index: i + 1, moved: true };
            this.renderVectors();
          });
          svg.append(mid);
        }

        // Draggable Vertex Handles (right-click interior vertex to remove bend)
        pts.forEach(([vx, vy], idx) => {
          const vh = svgEl('circle', { cx: vx, cy: vy, r: 5.5, class: 'vertex-handle' });
          vh.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            this.dragVertex = { cable, index: idx, moved: false };
          });
          vh.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (cable.coords.length > 2 && idx > 0 && idx < cable.coords.length - 1) {
              cable.coords.splice(idx, 1);
              this.cb.onCableGeometryCommit?.(cable.id);
              this.renderVectors();
            }
          });
          svg.append(vh);
        });
      }
    }

    // 5. Render Decluttered Labels (Zero Overlap!)
    if (this.layers.LABELS) {
      labelCandidates.sort((a, b) => b.priority - a.priority);
      const placedBoxes = [];
      for (const cand of labelCandidates) {
        const approxW = Math.max(28, cand.text.length * 6.4);
        const box = [cand.x - approxW / 2 - 2, cand.y - 11, cand.x + approxW / 2 + 2, cand.y + 3];
        const collides = placedBoxes.some(
          (b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]),
        );
        if (collides && cand.priority < 100) continue;
        placedBoxes.push(box);
        const lbl = svgEl('text', { x: cand.x, y: cand.y, 'text-anchor': 'middle', class: 'svg-label' });
        lbl.textContent = cand.text;
        svg.append(lbl);
      }
    }

    // 6. Draft Cable Rubber-Band & Snap Ring
    if (this.draftCable && this.draftCable.coords.length > 0) {
      const draftPts = this.draftCable.coords.map((c) => this.lngLatToScreen(c));
      if (this.mousePx) {
        const livePt = this.snapNode ? this.lngLatToScreen(this.snapNode.coord) : this.mousePx;
        draftPts.push(livePt);
      }
      const d = draftPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
      svg.append(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: '#22d3ee',
          'stroke-width': 2.5,
          'stroke-dasharray': '6 4',
          'pointer-events': 'none',
        }),
      );
      for (const p of draftPts.slice(0, -1)) {
        svg.append(svgEl('circle', { cx: p[0], cy: p[1], r: 3.5, fill: '#22d3ee', 'pointer-events': 'none' }));
      }
      if (this.mousePx) {
        const cursorCoord = this.snapNode
          ? this.snapNode.coord
          : this.screenToLngLat(this.mousePx[0], this.mousePx[1]);
        const previewCoords = [...this.draftCable.coords, cursorCoord];
        const totalM = Math.round(polylineLengthMeters(previewCoords));
        const tip = svgEl('text', { x: this.mousePx[0] + 12, y: this.mousePx[1] - 10, class: 'svg-label' });
        tip.textContent = `${totalM} m${this.autoRoute ? ' (Auto-Jalan)' : ''}${this.snapNode ? ` → Snap: ${this.snapNode.code}` : ''}`;
        svg.append(tip);
      }
    }

    // 7. Measure Tool Overlay
    if (this.measureCoords.length > 0) {
      const mPts = this.measureCoords.map((c) => this.lngLatToScreen(c));
      if (this.mousePx && this.tool === 'measure') mPts.push(this.mousePx);
      const d = mPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
      svg.append(svgEl('path', { d, fill: 'none', stroke: '#fbbf24', 'stroke-width': 2.5, 'stroke-dasharray': '5 4', 'pointer-events': 'none' }));
      const previewCoords = this.mousePx
        ? [...this.measureCoords, this.screenToLngLat(this.mousePx[0], this.mousePx[1])]
        : this.measureCoords;
      const distM = polylineLengthMeters(previewCoords);
      const last = mPts[mPts.length - 1];
      const lbl = svgEl('text', { x: last[0] + 10, y: last[1] - 10, class: 'svg-label' });
      lbl.textContent = `Jarak: ${distM.toFixed(1)} m`;
      svg.append(lbl);
    }

    // 8. Magnetic Snap Indicator Ring
    if (this.snapNode && (this.tool.startsWith('cable:') || this.dragVertex)) {
      const [sx, sy] = this.lngLatToScreen(this.snapNode.coord);
      svg.append(
        svgEl('circle', {
          cx: sx,
          cy: sy,
          r: 15,
          fill: 'rgba(34, 211, 238, 0.18)',
          stroke: '#22d3ee',
          'stroke-width': 2,
          'pointer-events': 'none',
        }),
      );
    }

    // 9. OTDR Fault Pin Marker
    if (this.otdrFault?.coord) {
      const [fx, fy] = this.lngLatToScreen(this.otdrFault.coord);
      const fg = svgEl('g', { transform: `translate(${fx.toFixed(1)}, ${fy.toFixed(1)})` });
      fg.append(svgEl('circle', { cx: 0, cy: 0, r: 10, class: 'otdr-pulse' }));
      fg.append(svgEl('circle', { cx: 0, cy: 0, r: 7, fill: '#ef4444', stroke: '#ffffff', 'stroke-width': 2 }));
      const txt = svgEl('text', { x: 0, y: -14, 'text-anchor': 'middle', class: 'svg-label' });
      txt.textContent = `⚡ OTDR PUTUS (${this.otdrFault.otdrMeters} m · ${this.otdrFault.cableCode})`;
      fg.append(txt);
      svg.append(fg);
    }

    // 10. Phase 5: Live NOC Real-Time Status Overlay & Root Cause Beacon
    if (this.nocAnalysis?.ontStates?.length) {
      const nodeMap = new Map((this.project.nodes || []).map((n) => [n.id, n]));
      for (const st of this.nocAnalysis.ontStates) {
        const node = nodeMap.get(st.nodeId);
        if (!node) continue;
        const [nx, ny] = this.lngLatToScreen(node.coord);
        const col = st.status === 'LOS' ? '#ef4444' : st.status === 'DEGRADED' ? '#f59e0b' : '#22c55e';
        const ng = svgEl('g', { transform: `translate(${nx.toFixed(1)}, ${ny.toFixed(1)})`, 'pointer-events': 'none' });
        if (st.status === 'LOS') {
          ng.append(svgEl('circle', { cx: 0, cy: 0, r: 10, class: 'otdr-pulse' }));
        }
        ng.append(svgEl('circle', { cx: 0, cy: 0, r: 11, fill: 'none', stroke: col, 'stroke-width': 2.6 }));
        svg.append(ng);
      }
      if (this.nocAnalysis.rootCause?.suspectNodeId) {
        const sus = nodeMap.get(this.nocAnalysis.rootCause.suspectNodeId);
        if (sus) {
          const [sx, sy] = this.lngLatToScreen(sus.coord);
          const sg = svgEl('g', { transform: `translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`, 'pointer-events': 'none' });
          sg.append(svgEl('circle', { cx: 0, cy: 0, r: 14, class: 'otdr-pulse' }));
          const lbl = svgEl('text', { x: 0, y: 24, 'text-anchor': 'middle', class: 'svg-label' });
          lbl.textContent = `⚠ ROOT CAUSE: ${sus.code} (${this.nocAnalysis.rootCause.affectedCount} LOS)`;
          sg.append(lbl);
          svg.append(sg);
        }
      }
    }

    // 11. Phase 3: Live Field Surveyor GPS Position Marker
    if (this.gpsCoord) {
      const [gx, gy] = this.lngLatToScreen(this.gpsCoord);
      const gg = svgEl('g', { transform: `translate(${gx.toFixed(1)}, ${gy.toFixed(1)})`, 'pointer-events': 'none' });
      gg.append(svgEl('circle', { cx: 0, cy: 0, r: 14, fill: 'rgba(56,189,248,0.22)', stroke: '#38bdf8', 'stroke-width': 1.5 }));
      gg.append(svgEl('circle', { cx: 0, cy: 0, r: 6, fill: '#0ea5e9', stroke: '#ffffff', 'stroke-width': 2 }));
      const lbl = svgEl('text', { x: 0, y: -15, 'text-anchor': 'middle', class: 'svg-label' });
      lbl.textContent = '📍 GPS Surveyor';
      gg.append(lbl);
      svg.append(gg);
    }

    // 12. Phase 5: Sales Coverage Check Radius & Nearest ODP Link
    if (this.coverageResult?.targetCoord) {
      const [tx, ty] = this.lngLatToScreen(this.coverageResult.targetCoord);
      const radiusPx = Math.max(12, (this.coverageResult.maxDropMeters || 150) / this.metersPerPixel());
      const col = this.coverageResult.covered ? '#22c55e' : '#ef4444';
      const cg = svgEl('g', { 'pointer-events': 'none' });
      cg.append(svgEl('circle', {
        cx: tx, cy: ty, r: radiusPx,
        fill: this.coverageResult.covered ? 'rgba(34,197,94,0.10)' : 'rgba(239,68,68,0.10)',
        stroke: col, 'stroke-width': 1.8, 'stroke-dasharray': '6 4',
      }));
      if (this.coverageResult.best?.odpCoord) {
        const [ox, oy] = this.lngLatToScreen(this.coverageResult.best.odpCoord);
        cg.append(svgEl('line', {
          x1: tx, y1: ty, x2: ox, y2: oy,
          stroke: col, 'stroke-width': 2.5, 'stroke-dasharray': '5 3',
        }));
      }
      cg.append(svgEl('circle', { cx: tx, cy: ty, r: 7, fill: col, stroke: '#ffffff', 'stroke-width': 2 }));
      const lbl = svgEl('text', { x: tx, y: ty - 13, 'text-anchor': 'middle', class: 'svg-label' });
      lbl.textContent = this.coverageResult.covered
        ? `✓ TERCOVER (${this.coverageResult.best.odpCode} · ${this.coverageResult.best.distanceMeters}m)`
        : '✕ DI LUAR COVERAGE';
      cg.append(lbl);
      svg.append(cg);
    }
  }

  _bindEvents() {
    const vp = this.viewport;

    vp.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const delta = e.deltaY < 0 ? 0.55 : -0.55;
      this.zoomBy(delta, [e.clientX - rect.left, e.clientY - rect.top]);
    }, { passive: false });

    vp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (this.tool === 'select' && !this.dragNode && !this.dragVertex) {
        this.isPanning = true;
        this.panStart = { x: e.clientX, y: e.clientY, center: [...this.center], moved: false };
        vp.classList.add('is-panning');
      }
    });

    window.addEventListener('pointermove', (e) => {
      const rect = vp.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      this.mousePx = [px, py];

      const coord = this.screenToLngLat(px, py);
      this.cb.onPointerCoord?.(coord);

      if (this.dragVertex) {
        const { cable, index } = this.dragVertex;
        const snap = (index === 0 || index === cable.coords.length - 1) ? this.findSnapNode(px, py, 18) : null;
        this.snapNode = snap;
        const pt = snap ? [...snap.coord] : [Math.round(coord[0] * 1e6) / 1e6, Math.round(coord[1] * 1e6) / 1e6];
        cable.coords[index] = pt;
        if (index === 0) cable.fromNodeId = snap?.id || null;
        if (index === cable.coords.length - 1) cable.toNodeId = snap?.id || null;
        this.dragVertex.moved = true;
        this.scheduleVectorRender();
        return;
      }

      if (this.dragNode) {
        const dist = Math.hypot(e.clientX - this.dragNode.startPx[0], e.clientY - this.dragNode.startPx[1]);
        if (dist > 3) {
          this.dragNode.moved = true;
          this.cb.onMoveNodeLive?.(this.dragNode.node.id, this.dragNode.origCoord, coord);
          this.dragNode.origCoord = coord;
          this.scheduleVectorRender();
        }
        return;
      }

      if (this.isPanning && this.panStart) {
        const dx = e.clientX - this.panStart.x;
        const dy = e.clientY - this.panStart.y;
        if (Math.hypot(dx, dy) > 2) this.panStart.moved = true;
        const [wx, wy] = this.lngLatToWorld(this.panStart.center);
        this.center = this.worldToLngLat([wx - dx, wy - dy]);
        this.scheduleRender();
        return;
      }

      if (this.tool.startsWith('cable:')) {
        this.snapNode = this.findSnapNode(px, py);
        this.scheduleVectorRender();
      } else if (this.tool === 'measure' && this.measureCoords.length > 0) {
        this.scheduleVectorRender();
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.dragVertex) {
        const { cable, moved } = this.dragVertex;
        this.dragVertex = null;
        this.snapNode = null;
        if (moved) this.cb.onCableGeometryCommit?.(cable.id);
        this.renderVectors();
      }
      if (this.dragNode) {
        const wasMoved = this.dragNode.moved;
        const id = this.dragNode.node.id;
        this.dragNode = null;
        if (wasMoved) this.cb.onMoveNodeCommit?.(id);
      }
      if (this.isPanning) {
        this.isPanning = false;
        vp.classList.remove('is-panning');
      }
    });

    vp.addEventListener('click', async (e) => {
      if (this.panStart?.moved) {
        this.panStart = null;
        return;
      }
      const rect = vp.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const coord = this.screenToLngLat(px, py);

      if (this.tool === 'select') {
        this.cb.onSelect(null);
        return;
      }

      if (this.tool === 'coverage') {
        this.cb.onCoveragePick?.(coord);
        return;
      }

      if (this.tool === 'measure') {
        this.measureCoords.push(coord);
        this.renderVectors();
        return;
      }

      if (this.tool.startsWith('node:')) {
        const nodeType = this.tool.split(':')[1];
        this.cb.onCreateNode?.(nodeType, coord);
        return;
      }

      if (this.tool.startsWith('cable:') && !this._routingBusy) {
        const [, cableType, coresStr] = this.tool.split(':');
        const snap = this.findSnapNode(px, py);
        const pt = snap ? [...snap.coord] : coord;

        if (!this.draftCable) {
          this.draftCable = {
            type: cableType,
            cores: Number(coresStr) || 12,
            fromNodeId: snap?.id || null,
            toNodeId: null,
            coords: [pt],
          };
        } else {
          const prev = this.draftCable.coords[this.draftCable.coords.length - 1];
          if (this.autoRoute && this.cb.onRouteSegment) {
            this._routingBusy = true;
            try {
              const routed = await this.cb.onRouteSegment(prev, pt);
              if (Array.isArray(routed) && routed.length >= 2) {
                this.draftCable.coords.push(...routed.slice(1));
              } else {
                this.draftCable.coords.push(pt);
              }
            } finally {
              this._routingBusy = false;
            }
          } else {
            this.draftCable.coords.push(pt);
          }

          if (snap && snap.id !== this.draftCable.fromNodeId && this.draftCable.coords.length >= 2) {
            this.draftCable.toNodeId = snap.id;
            const finished = this.draftCable;
            this.draftCable = null;
            this.cb.onCreateCable?.(finished);
            return;
          }
        }
        this.renderVectors();
      }
    });

    vp.addEventListener('dblclick', (e) => {
      if (this.draftCable && this.draftCable.coords.length >= 2) {
        e.preventDefault();
        if (this.draftCable.coords.length > 2) this.draftCable.coords.pop();
        const finished = this.draftCable;
        this.draftCable = null;
        this.cb.onCreateCable?.(finished);
      } else if (this.tool === 'measure') {
        this.measureCoords = [];
        this.renderVectors();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.draftCable = null;
        this.measureCoords = [];
        this.cb.onCancelTool?.();
        this.renderVectors();
      } else if (e.key === 'Enter' && this.draftCable && this.draftCable.coords.length >= 2) {
        const finished = this.draftCable;
        this.draftCable = null;
        this.cb.onCreateCable?.(finished);
      }
    });

    new ResizeObserver(() => this.render()).observe(vp);
  }

  _emitViewportStats() {
    const mpp = this.metersPerPixel();
    const scaleMeters = Math.round(mpp * 90);
    this.cb.onViewportStats?.({ zoom: this.zoom, scaleMeters });
  }
}

function buildNodeShape(st) {
  const r = st.r;
  const stroke = '#0b111b';
  if (st.shape === 'square') {
    return svgEl('rect', { x: -r, y: -r, width: r * 2, height: r * 2, rx: 2, fill: st.color, stroke, 'stroke-width': 2 });
  }
  if (st.shape === 'rounded') {
    return svgEl('rect', { x: -r, y: -r, width: r * 2, height: r * 2, rx: 4, fill: st.color, stroke, 'stroke-width': 2 });
  }
  if (st.shape === 'diamond') {
    return svgEl('polygon', { points: `0,${-r - 1} ${r + 1},0 0,${r + 1} ${-r - 1},0`, fill: st.color, stroke, 'stroke-width': 2 });
  }
  if (st.shape === 'hex') {
    const pts = Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
    }).join(' ');
    return svgEl('polygon', { points: pts, fill: st.color, stroke: '#ffffff', 'stroke-width': 2 });
  }
  if (st.shape === 'manhole') {
    const g = svgEl('g');
    g.append(svgEl('rect', { x: -r, y: -r, width: r * 2, height: r * 2, fill: st.color, stroke, 'stroke-width': 1.8 }));
    g.append(svgEl('rect', { x: -r * 0.45, y: -r * 0.45, width: r * 0.9, height: r * 0.9, fill: stroke }));
    return g;
  }
  if (st.shape === 'house') {
    return svgEl('polygon', {
      points: `0,${-r - 2} ${r + 1},${-1} ${r - 1},${r} ${-r + 1},${r} ${-r - 1},${-1}`,
      fill: st.color,
      stroke,
      'stroke-width': 1.8,
    });
  }
  return svgEl('circle', { cx: 0, cy: 0, r, fill: st.color, stroke, 'stroke-width': 1.8 });
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
