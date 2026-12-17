// ==========================================================
// Lista de Presentes · João & Maisa
// ==========================================================

const PLACEHOLDER_IMAGE = 'imagens/placeholder.jpg'; // checkout.js reconhece este valor

let allProducts = [];
let filteredProducts = [];
let currentProduct = null;
let selectedPriceRange = 'all';

let imageLinksMap = {};      // nome do arquivo -> URL do produto
let imageByUrl = new Map();  // URL do produto -> nome do arquivo (índice reverso)
let produtosComprados = {};

// ---------- Utilidades ----------

async function fetchJSON(path, fallback) {
    try {
        const response = await fetch(path, { cache: 'no-cache' });
        if (!response.ok) throw new Error(response.status);
        return await response.json();
    } catch (error) {
        console.warn(`Não foi possível carregar ${path}:`, error);
        return fallback;
    }
}

function escapeHTML(str) {
    return String(str).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
}

// Remove acentos e caracteres especiais (os arquivos em imagens_unidas estão assim)
function normalizeFileName(filename) {
    return filename
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9\s.\-()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function imagePath(imageName) {
    return `imagens_unidas/${normalizeFileName(imageName)}`;
}

// ---------- Imagens ----------

const SPECIAL_IMAGE_MAPPINGS = [
    ['brastemp.com.br/maquina-de-lavar-brastemp-16kg-cinza-platinum-bwf16a9', 'Máquina de Lavar Brastemp 16Kg Cinza Platinum com Ciclo Tira Manchas Advanced e Smart Sensor - BWF16A9.webp'],
    ['aparelho-de-jantar-bio-campestre-floral', 'Aparelho de Jantar Bio Campestre Floral.webp'],
    ['sala-de-jantar/aparelho', 'Aparelho de Jantar Bio Campestre Floral.webp']
];

function findImageForUrl(url) {
    // 1. Correspondência exata (O(1))
    const exact = imageByUrl.get(url);
    if (exact) return imagePath(exact);

    const lowerUrl = url.toLowerCase();

    // 2. Mapeamentos especiais
    for (const [pattern, imageName] of SPECIAL_IMAGE_MAPPINGS) {
        if (lowerUrl.includes(pattern)) return imagePath(imageName);
    }

    // 3. Palavras-chave do caminho da URL
    let path = lowerUrl;
    try { path = new URL(url).pathname.toLowerCase(); } catch (_) { /* usa a URL inteira */ }
    const keywords = path.replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 3);

    let bestMatch = null;
    let bestScore = 0;
    for (const imageName of Object.keys(imageLinksMap)) {
        const candidate = normalizeFileName(imageName).toLowerCase();
        let score = 0;
        for (const keyword of keywords) {
            if (candidate.includes(keyword)) score += keyword.length;
        }
        if (score > bestScore) {
            bestScore = score;
            bestMatch = imageName;
        }
    }

    return bestScore > 5 && bestMatch ? imagePath(bestMatch) : PLACEHOLDER_IMAGE;
}

// ---------- Nomes ----------

function extractProductName(url) {
    let pathname;
    try {
        pathname = new URL(url).pathname.toLowerCase();
    } catch (_) {
        return 'produto';
    }

    return pathname.split('/')
        .filter(part => part && !/^\d/.test(part))
        .join('-')
        .replace(/-p-/, '-')
        .replace(/-\d+$/, '')
        .replace(/mlb-\d+/gi, '')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'produto';
}

// Nome "bonito" (com acentos) vindo do nome do arquivo em imagens_links.json
function exactImageName(url) {
    let name = imageByUrl.get(url);
    if (!name) {
        const lowerUrl = url.toLowerCase();
        const special = SPECIAL_IMAGE_MAPPINGS.find(([pattern]) => lowerUrl.includes(pattern));
        if (special) name = special[1];
    }
    return name ? name.replace(/\.[a-z0-9]+$/i, '').replace(/\s+-\s+[A-Z0-9-]+$/, '').trim() : null;
}

// Tira códigos de loja do fim do nome ("Mlb53264816", "Up Mlbu3796784893", "Dp B0h95jnt57"...)
const JUNK_WORD = /^(mlbu?\d+|up|dp|p|refa\w*|refsr\w*|b0[a-z0-9]{8}|\w*sku\w*|i?\d{6,}\w*)$/i;
const UTF8_SLUGS = { c3a7: 'ç', c3a3: 'ã', c3a1: 'á', c3a9: 'é', c3b3: 'ó', c3aa: 'ê', c3ad: 'í', c3ba: 'ú', c3b5: 'õ', c3a2: 'â', c3b4: 'ô' };
function cleanDisplayName(name) {
    const words = name
        .replace(/(c3[a-b][0-9a-f])/gi, m => UTF8_SLUGS[m.toLowerCase()] || m)
        .replace(/^Produto\s+/, '')
        .split(' ');
    while (words.length > 2 && JUNK_WORD.test(words[words.length - 1])) words.pop();
    return words.join(' ');
}

const ELECTRO_KEYWORDS = [
    'fogao', 'microondas', 'lava louca', 'maquina de lavar', 'depurador',
    'purificador', 'fritadeira', 'air fryer', 'multiprocessador', 'batedeira', 'mixer',
    'chaleira eletrica', 'sanduicheira', 'grill', 'torradeira', 'centrifuga',
    'panificadora', 'waffle', 'panquequeira', 'crepeira', 'pipoqueira',
    'churrasqueira', 'balanca', 'aspirador', 'geladeira', 'chuveiro', 'abajur',
    'cafeteira', 'liquidificador', 'ferro de passar', 'eletric'
];
function isElectroElectronic(lowerName) {
    return ELECTRO_KEYWORDS.some(keyword => lowerName.includes(keyword));
}

function parsePrice(priceStr) {
    const match = priceStr.match(/R\$\s*([\d.,]+)/);
    if (!match) return 0;
    return parseFloat(match[1].replace(/\./g, '').replace(',', '.')) || 0;
}

// ---------- Carregamento ----------

async function loadProducts() {
    try {
        const [links, comprados, text] = await Promise.all([
            fetchJSON('imagens_links.json', {}),
            fetchJSON('produtos_comprados.json', {}),
            fetch('links.txt', { cache: 'no-cache' }).then(r => {
                if (!r.ok) throw new Error(r.status);
                return r.text();
            })
        ]);

        imageLinksMap = links;
        produtosComprados = comprados;
        imageByUrl = new Map(Object.entries(imageLinksMap).map(([name, url]) => [url, name]));

        allProducts = text.split(/\r?\n/)
            .map((line, index) => {
                const parts = line.split('\t');
                if (parts.length < 2 || !parts[1].trim()) return null;

                const priceStr = parts[0].trim();
                const url = parts[1].trim();

                // "rawName" é o formato usado como chave em produtos_comprados.json
                let rawName = extractProductName(url)
                    .replace(/-/g, ' ')
                    .replace(/\b\w/g, l => l.toUpperCase());
                if (rawName.length < 5) rawName = `Produto ${index + 1}`;

                // Usa o nome do arquivo de imagem quando ele é descritivo (3+ palavras)
                const fromImage = exactImageName(url);
                const fromSlug = cleanDisplayName(rawName);
                const slugIsJunk = /^(dp|product|produto \d+)\b/i.test(fromSlug);
                let name = fromImage && (fromImage.split(/\s+/).length >= 3 || slugIsJunk) ? fromImage : fromSlug;
                name = name.charAt(0).toUpperCase() + name.slice(1);

                return {
                    name,
                    rawName,
                    price: parsePrice(priceStr),
                    originalPrice: priceStr,
                    url,
                    image: findImageForUrl(url),
                    isElectroElectronic: isElectroElectronic(rawName.toLowerCase()),
                    comprado: produtosComprados[rawName] === true || produtosComprados[name] === true,
                    index: index + 1
                };
            })
            .filter(Boolean);

        // Disponíveis primeiro, depois por preço (maior -> menor)
        allProducts.sort((a, b) => (a.comprado - b.comprado) || (b.price - a.price));
    } catch (error) {
        console.error('Erro ao carregar produtos:', error);
        allProducts = [];
    }

    filterProductsByPrice(selectedPriceRange);
}

// ---------- Filtro ----------

function filterProductsByPrice(range) {
    selectedPriceRange = range;

    if (range === 'all') {
        filteredProducts = allProducts.slice();
    } else if (range === '1001-2000') {
        filteredProducts = allProducts.filter(p => p.price > 1000);
    } else {
        const [min, max] = range.split('-').map(Number);
        filteredProducts = allProducts.filter(p => p.price >= min && p.price <= max);
    }

    updateProductDisplay();
    updateStats();
    document.querySelectorAll('input[name="priceFilter"]').forEach(radio => {
        radio.checked = radio.value === range;
    });
}

// ---------- Renderização ----------

function updateProductDisplay() {
    const grid = document.getElementById('productsGrid');
    const empty = document.getElementById('noProductsMessage');
    if (!grid) return;

    const fragment = document.createDocumentFragment();
    filteredProducts.forEach((product, i) => fragment.appendChild(createProductCard(product, i)));
    grid.replaceChildren(fragment);

    if (empty) empty.style.display = filteredProducts.length ? 'none' : 'block';
}

function createProductCard(product, position) {
    const card = document.createElement('article');
    card.className = 'product-card' + (product.comprado ? ' produto-comprado' : '');
    card.style.animationDelay = `${Math.min(position, 12) * 40}ms`;

    const hasImage = product.image !== PLACEHOLDER_IMAGE;
    // A imagem só é carregada quando o card chega perto da tela (ver lazyImages)
    const imageStyle = hasImage ? ` data-bg="${encodeURI(product.image).replace(/"/g, '%22')}"` : '';
    const iconClass = product.isElectroElectronic ? 'fas fa-plug' : 'fas fa-gift';
    const name = escapeHTML(product.name);

    card.innerHTML = `
        <div class="product-image${hasImage ? '' : ' no-image'}" role="img" aria-label="${name}"${imageStyle}>
            <i class="${iconClass}"></i>
            ${product.comprado ? `
            <div class="produto-adquirido-overlay">
                <div class="check-verde"><i class="fas fa-check-circle"></i></div>
                <span class="texto-adquirido">Presente recebido</span>
            </div>` : ''}
        </div>
        <div class="product-info">
            <h3 class="product-name" title="${name}">${name}</h3>
            <div class="product-price">${escapeHTML(product.originalPrice)}</div>
            <div class="product-actions">
                <button type="button" class="btn-presentear glass glass--tint glass-interactive" data-index="${allProducts.indexOf(product)}" ${product.comprado ? 'disabled' : ''}>
                    ${product.comprado ? 'Presenteado' : 'Presentear'}
                </button>
                <a href="${escapeHTML(product.url)}" target="_blank" rel="noopener noreferrer"
                   class="btn-comprar-externo glass glass-interactive" title="Abrir na loja"
                   ${product.comprado ? 'aria-disabled="true" tabindex="-1" style="pointer-events:none"' : ''}>
                    Ver produto
                </a>
            </div>
        </div>
    `;

    if (hasImage) lazyImages.observe(card.querySelector('.product-image'));

    return card;
}

// Carregamento preguiçoso das fotos: antes eram ~13 MB baixados de uma vez
const lazyImages = (() => {
    const load = (el) => {
        const src = el.dataset.bg;
        if (!src) return;
        delete el.dataset.bg;
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => { el.style.backgroundImage = `url('${src.replace(/'/g, '%27')}')`; };
        // Se a imagem não existir no servidor, mostra o ícone no lugar
        img.onerror = () => el.classList.add('no-image');
        img.src = src;
    };
    if (!('IntersectionObserver' in window)) return { observe: load };
    const io = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (!e.isIntersecting) return;
            io.unobserve(e.target);
            load(e.target);
        });
    }, { rootMargin: '600px 0px' });
    return { observe: (el) => io.observe(el) };
})();

function updateStats() {
    const total = document.getElementById('totalItems');
    const filtered = document.getElementById('filteredItems');
    if (total) total.textContent = allProducts.length;
    if (filtered) filtered.textContent = filteredProducts.length;
}

// ---------- Modal / checkout ----------

function showVoltageModal() {
    const modal = document.getElementById('voltageModal');
    if (!modal) return;
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    document.getElementById('understandBtn')?.focus({ preventScroll: true });
}

function closeModal() {
    const modal = document.getElementById('voltageModal');
    if (!modal) return;
    modal.classList.remove('active');
    document.body.style.overflow = '';
}

function proceedToCheckout() {
    if (!currentProduct) return;
    try {
        localStorage.setItem('selectedProduct', JSON.stringify(currentProduct));
    } catch (error) {
        console.error('Não foi possível salvar o produto:', error);
    }
    window.location.href = 'checkout.html';
}

// ---------- Eventos ----------

function initializeEvents() {
    document.querySelectorAll('input[name="priceFilter"]').forEach(radio => {
        radio.addEventListener('change', e => {
            if (e.target.checked) filterProductsByPrice(e.target.value);
        });
    });

    document.getElementById('clearFilterBtn')?.addEventListener('click', () => filterProductsByPrice('all'));

    // Um único listener para todos os botões "Presentear"
    document.getElementById('productsGrid')?.addEventListener('click', e => {
        const button = e.target.closest('.btn-presentear');
        if (!button || button.disabled) return;
        currentProduct = allProducts[Number(button.dataset.index)];
        if (currentProduct) showVoltageModal();
    });

    document.getElementById('closeModal')?.addEventListener('click', closeModal);
    document.getElementById('cancelBtn')?.addEventListener('click', closeModal);
    document.getElementById('understandBtn')?.addEventListener('click', () => {
        closeModal();
        proceedToCheckout();
    });

    const overlay = document.getElementById('voltageModal');
    overlay?.addEventListener('click', e => {
        if (e.target === overlay) closeModal();
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && overlay?.classList.contains('active')) closeModal();
    });
}

document.addEventListener('DOMContentLoaded', () => {
    initializeEvents();
    loadProducts();
});

// Ao voltar do checkout pelo botão "voltar" do navegador, garante que a página não fique travada
window.addEventListener('pageshow', () => {
    document.body.style.overflow = '';
    document.getElementById('voltageModal')?.classList.remove('active');
});

// ---------- Copiar (PIX e endereço) ----------

async function copyText(text) {
    let copied = false;
    try {
        await navigator.clipboard.writeText(text);
        copied = true;
    } catch (_) {
        // Fallback para navegadores antigos / http sem permissão
        const temp = document.createElement('textarea');
        temp.value = text;
        temp.setAttribute('readonly', '');
        temp.style.cssText = 'position:fixed;opacity:0;';
        document.body.appendChild(temp);
        temp.select();
        try { copied = document.execCommand('copy'); } catch (__) { copied = false; }
        temp.remove();
    }
    return copied;
}

async function copyPixKey(key, name) {
    if (await copyText(key)) {
        showCopyFeedback(`Chave PIX de ${name} copiada!`);
    } else {
        alert(`Não foi possível copiar. Chave PIX ${name}: ${key}`);
    }
}

async function copyAddress() {
    const address = document.getElementById('deliveryAddress').innerText
        .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
    if (await copyText(address)) {
        showCopyFeedback('Endereço copiado!');
    } else {
        alert(`Não foi possível copiar. Endereço:\n${address}`);
    }
}

async function copyCep() {
    const cep = document.getElementById('deliveryAddress').innerText.match(/\d{5}-\d{3}/)[0];
    if (await copyText(cep)) {
        showCopyFeedback('CEP copiado!');
    } else {
        alert(`Não foi possível copiar. CEP: ${cep}`);
    }
}

let feedbackTimer;
function showCopyFeedback(message) {
    document.querySelector('.pix-copy-feedback')?.remove();
    clearTimeout(feedbackTimer);

    const feedback = document.createElement('div');
    feedback.className = 'pix-copy-feedback glass glass--dark';
    feedback.setAttribute('role', 'status');
    feedback.innerHTML = `<i class="fas fa-check-circle"></i> ${escapeHTML(message)}`;
    document.body.appendChild(feedback);

    requestAnimationFrame(() => requestAnimationFrame(() => feedback.classList.add('show')));

    feedbackTimer = setTimeout(() => {
        feedback.classList.remove('show');
        setTimeout(() => feedback.remove(), 350);
    }, 2800);
}
