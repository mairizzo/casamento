// ==========================================================
// Liquid Glass para web
// Recria o comportamento do GlassView (expo-glass-effect / UIGlassEffect):
//  - refração de lente nas bordas (mapa de deslocamento por elemento)
//  - leve aberração cromática na borda
//  - desfoque + saturação
//  - isInteractive: brilho especular que segue o ponteiro
// A refração usa backdrop-filter com filtro SVG, suportado em navegadores
// Chromium (Chrome, Edge, Brave, Opera). Nos outros fica só o vidro fosco.
// ==========================================================
(function () {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
    const supportsRefraction = brands.some(b => /Chromium/i.test(b.brand));

    if (supportsRefraction) document.documentElement.classList.add('lg-refract');

    // ---------- Mapa de deslocamento (lente convexa com borda arredondada) ----------
    const mapCache = new Map();

    function buildDisplacementMap(w, h, radius, bezel) {
        const key = `${w}x${h}r${radius}b${bezel}`;
        if (mapCache.has(key)) return mapCache.get(key);

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        const img = ctx.createImageData(w, h);
        const data = img.data;
        const hw = w / 2, hh = h / 2;

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const px = x + 0.5 - hw;
                const py = y + 0.5 - hh;
                const qx = Math.abs(px) - (hw - radius);
                const qy = Math.abs(py) - (hh - radius);

                // distância (positiva) da borda para dentro
                const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
                const inside = Math.min(Math.max(qx, qy), 0);
                const dist = radius - (outside + inside);

                let dx = 0, dy = 0;
                if (dist > 0 && dist < bezel) {
                    // normal da superfície (aponta para fora)
                    let nx, ny;
                    if (qx > 0 && qy > 0) {
                        const len = Math.hypot(qx, qy) || 1;
                        nx = qx / len; ny = qy / len;
                    } else if (qx > qy) {
                        nx = 1; ny = 0;
                    } else {
                        nx = 0; ny = 1;
                    }
                    nx *= px < 0 ? -1 : 1;
                    ny *= py < 0 ? -1 : 1;

                    // perfil de lente convexa (arco de círculo): quase nada no
                    // miolo e uma curva forte bem na borda, como o vidro do iOS
                    const t = 1 - dist / bezel;
                    const strength = 1 - Math.sqrt(1 - t * t);
                    // amostra para dentro: o fundo "dobra" ao entrar na lente
                    dx = -nx * strength;
                    dy = -ny * strength;
                }

                const i = (y * w + x) * 4;
                data[i] = 128 + dx * 127;
                data[i + 1] = 128 + dy * 127;
                data[i + 2] = 128;
                data[i + 3] = 255;
            }
        }

        ctx.putImageData(img, 0, 0);
        const url = canvas.toDataURL();
        mapCache.set(key, url);
        return url;
    }

    // ---------- Filtro SVG por elemento ----------
    let defs = null;
    let filterSeq = 0;

    function ensureDefs() {
        if (defs) return defs;
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        svg.style.pointerEvents = 'none';
        defs = document.createElementNS(SVG_NS, 'defs');
        svg.appendChild(defs);
        document.body.appendChild(svg);
        return defs;
    }

    function el(name, attrs) {
        const node = document.createElementNS(SVG_NS, name);
        for (const k in attrs) node.setAttribute(k, attrs[k]);
        return node;
    }

    function channel(matrixRow) {
        // isola um canal de cor mantendo alpha
        return matrixRow;
    }

    function readOptions(node) {
        const cs = getComputedStyle(node);
        const num = (v, d) => {
            const n = parseFloat(cs.getPropertyValue(v));
            return isNaN(n) ? d : n;
        };
        return {
            blur: num('--lg-refract-blur', 0.8),
            saturate: num('--lg-refract-saturate', 1.7),
            depth: num('--lg-refract-depth', 1),
            aberration: num('--lg-refract-aberration', 1),
        };
    }

    function applyRefraction(node) {
        const w = Math.round(node.offsetWidth);
        const h = Math.round(node.offsetHeight);
        if (w < 4 || h < 4) return;

        const cs = getComputedStyle(node);
        let radius = parseFloat(cs.borderTopLeftRadius) || 0;
        radius = Math.min(radius, w / 2, h / 2);

        const opts = readOptions(node);
        const bezel = Math.max(8, Math.min(Math.min(w, h) * 0.5, 40));
        const scale = bezel * 1.6 * opts.depth;
        const sig = `${w}|${h}|${radius}|${bezel}|${scale}|${opts.blur}|${opts.saturate}|${opts.aberration}`;
        if (node.__lgSig === sig) return;
        node.__lgSig = sig;

        const map = buildDisplacementMap(w, h, Math.round(radius), Math.round(bezel));
        const id = node.__lgId || (node.__lgId = 'lg-f-' + (++filterSeq));

        let filter = document.getElementById(id);
        if (filter) filter.remove();

        filter = el('filter', {
            id,
            x: 0, y: 0, width: w, height: h,
            filterUnits: 'userSpaceOnUse',
            primitiveUnits: 'userSpaceOnUse',
            'color-interpolation-filters': 'sRGB',
        });

        filter.appendChild(el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: opts.blur, result: 'blur' }));
        filter.appendChild(el('feImage', {
            href: map, x: 0, y: 0, width: w, height: h,
            preserveAspectRatio: 'none', result: 'map',
        }));

        // Aberração cromática: cada canal refrata um pouco diferente
        const ab = 0.09 * opts.aberration;
        const channels = [
            { s: scale * (1 + ab), m: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', r: 'cr' },
            { s: scale,            m: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', r: 'cg' },
            { s: scale * (1 - ab), m: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', r: 'cb' },
        ];
        channels.forEach(c => {
            filter.appendChild(el('feDisplacementMap', {
                in: 'blur', in2: 'map', scale: c.s,
                xChannelSelector: 'R', yChannelSelector: 'G', result: c.r + 'd',
            }));
            filter.appendChild(el('feColorMatrix', { in: c.r + 'd', type: 'matrix', values: channel(c.m), result: c.r }));
        });
        filter.appendChild(el('feBlend', { in: 'cr', in2: 'cg', mode: 'screen', result: 'crg' }));
        filter.appendChild(el('feBlend', { in: 'crg', in2: 'cb', mode: 'screen', result: 'rgb' }));
        filter.appendChild(el('feColorMatrix', { in: 'rgb', type: 'saturate', values: opts.saturate }));

        ensureDefs().appendChild(filter);
        node.style.backdropFilter = `url(#${id})`;
    }

    // ---------- Observadores ----------
    const resizeObserver = supportsRefraction
        ? new ResizeObserver(entries => entries.forEach(e => applyRefraction(e.target)))
        : null;

    function register(node) {
        if (!resizeObserver || node.__lgRegistered) return;
        node.__lgRegistered = true;
        resizeObserver.observe(node);
    }

    function scan(root) {
        if (!root.querySelectorAll) return;
        // Refração só em barras e botões grandes marcados com .glass--refract:
        // cada filtro SVG custa caro na GPU, então não aplicamos em todo botão.
        if (root.classList && root.classList.contains('glass--refract')) register(root);
        root.querySelectorAll('.glass--refract').forEach(register);
    }

    function init() {
        if (supportsRefraction) {
            scan(document.body);
            new MutationObserver(muts => {
                muts.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && scan(n)));
            }).observe(document.body, { childList: true, subtree: true });

            // fontes carregadas mudam tamanhos -> recalcula
            if (document.fonts && document.fonts.ready) {
                document.fonts.ready.then(() => document.querySelectorAll('.glass--refract').forEach(n => {
                    n.__lgSig = null;
                    applyRefraction(n);
                }));
            }
        }
        onScroll();
    }

    // ---------- isInteractive: brilho que segue o ponteiro ----------
    // Agrupa as atualizações em um por quadro para não recalcular estilo a cada evento
    let pendingPointer = null;
    document.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return; // no toque não há "hover"
        const first = pendingPointer === null;
        pendingPointer = e;
        if (!first) return;
        requestAnimationFrame(() => {
            const ev = pendingPointer;
            pendingPointer = null;
            const node = ev.target.closest && ev.target.closest('.glass-interactive');
            if (!node) return;
            const r = node.getBoundingClientRect();
            node.style.setProperty('--lg-x', ((ev.clientX - r.left) / r.width * 100).toFixed(1) + '%');
            node.style.setProperty('--lg-y', ((ev.clientY - r.top) / r.height * 100).toFixed(1) + '%');
        });
    }, { passive: true });

    // ---------- Barra superior mais sólida depois de rolar ----------
    function onScroll() {
        document.querySelectorAll('[data-glass-scroll]').forEach(bar => {
            bar.classList.toggle('is-scrolled', window.scrollY > 24);
        });
    }
    window.addEventListener('scroll', onScroll, { passive: true });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
