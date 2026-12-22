"""HSN / SAC search service combining curated GST directory, GSTN master codes, and optional live lookup."""

from __future__ import annotations

import httpx

from src.core.validation import _known_hsn_sac_codes

HSN_DIRECTORY: list[dict[str, object]] = [
    # Electronics, IT & Telecom
    {"code": "8471", "description": "Laptops, desktops, tablets & computers", "gst_rate": 18},
    {"code": "8473", "description": "Computer parts, RAM, SSD, motherboard & accessories", "gst_rate": 18},
    {"code": "8443", "description": "Printers, scanners, copiers & ink cartridges", "gst_rate": 18},
    {"code": "8517", "description": "Mobile phones, smartphones, routers & modems", "gst_rate": 18},
    {"code": "8528", "description": "Monitors, LED TVs, projectors & display units", "gst_rate": 18},
    {"code": "8525", "description": "CCTV cameras, webcams & digital cameras", "gst_rate": 18},
    {"code": "8518", "description": "Headphones, earphones, speakers & microphones", "gst_rate": 18},
    {"code": "8523", "description": "Pen drives, memory cards, SSDs & storage media", "gst_rate": 18},
    {"code": "8504", "description": "Chargers, power adapters, UPS, inverters & transformers", "gst_rate": 18},
    {"code": "8507", "description": "Batteries, power banks & lithium-ion accumulators", "gst_rate": 18},
    {"code": "8544", "description": "USB cables, HDMI, LAN & insulated electrical wires", "gst_rate": 18},
    {"code": "8541", "description": "Solar panels, photovoltaic cells & LED diodes", "gst_rate": 12},
    {"code": "8536", "description": "Electrical switches, sockets, MCBs & plugs", "gst_rate": 18},
    {"code": "8539", "description": "LED bulbs, tube lights & lighting fixtures", "gst_rate": 18},
    # Home & Kitchen Appliances
    {"code": "8414", "description": "Ceiling fans, exhaust fans & air compressors", "gst_rate": 18},
    {"code": "8415", "description": "Air conditioners (AC) & cooling units", "gst_rate": 28},
    {"code": "8418", "description": "Refrigerators, freezers & water coolers", "gst_rate": 18},
    {"code": "8450", "description": "Washing machines & laundry appliances", "gst_rate": 18},
    {"code": "8516", "description": "Water heaters, geysers, irons & induction cooktops", "gst_rate": 18},
    {"code": "8509", "description": "Mixer grinders, blenders & kitchen appliances", "gst_rate": 18},
    # Furniture, Stationery & Office
    {"code": "9403", "description": "Office furniture, tables, cupboards & wooden furniture", "gst_rate": 18},
    {"code": "9401", "description": "Chairs, office seating & sofas", "gst_rate": 18},
    {"code": "9404", "description": "Mattresses, pillows & bedding articles", "gst_rate": 18},
    {"code": "4820", "description": "Notebooks, registers, diaries & account books", "gst_rate": 12},
    {"code": "4802", "description": "A4 printing paper, copier paper & stationery paper", "gst_rate": 12},
    {"code": "9608", "description": "Ballpoint pens, markers & writing instruments", "gst_rate": 18},
    {"code": "4901", "description": "Printed books, brochures & educational books", "gst_rate": 0},
    # Garments, Footwear & Textiles
    {"code": "6109", "description": "T-shirts, vests & knitted cotton garments", "gst_rate": 5},
    {"code": "6203", "description": "Men's trousers, suits, shirts & readymade garments", "gst_rate": 12},
    {"code": "6204", "description": "Women's dresses, kurtis, sarees & readymade apparel", "gst_rate": 12},
    {"code": "5208", "description": "Woven cotton fabrics & textile cloth", "gst_rate": 5},
    {"code": "6403", "description": "Leather shoes, sandals & footwear", "gst_rate": 18},
    {"code": "6402", "description": "Sports shoes, slippers & rubber/plastic footwear", "gst_rate": 12},
    {"code": "4202", "description": "Laptop bags, backpacks, handbags & wallets", "gst_rate": 18},
    # Food, Grocery & FMCG
    {"code": "1006", "description": "Rice (packaged & branded)", "gst_rate": 5},
    {"code": "1101", "description": "Wheat flour (atta / maida)", "gst_rate": 5},
    {"code": "0401", "description": "Milk & fresh dairy (unpackaged / UHT)", "gst_rate": 0},
    {"code": "0405", "description": "Butter, ghee & dairy spreads", "gst_rate": 12},
    {"code": "0902", "description": "Tea leaves & packaged tea", "gst_rate": 5},
    {"code": "0901", "description": "Coffee beans & ground coffee", "gst_rate": 5},
    {"code": "1701", "description": "Sugar & jaggery", "gst_rate": 5},
    {"code": "1507", "description": "Edible cooking oil (soyabean / mustard / sunflower)", "gst_rate": 5},
    {"code": "1905", "description": "Biscuits, bread, cakes & bakery items", "gst_rate": 18},
    {"code": "2201", "description": "Packaged drinking water & mineral water", "gst_rate": 18},
    {"code": "3401", "description": "Bath soap, handwash & detergents", "gst_rate": 18},
    {"code": "3304", "description": "Cosmetics, skin care & beauty products", "gst_rate": 18},
    {"code": "3305", "description": "Hair oil, shampoo & hair care products", "gst_rate": 18},
    # Hardware, Construction, Plumbing & Auto
    {"code": "2523", "description": "Portland cement & building cement", "gst_rate": 28},
    {"code": "7214", "description": "TMT steel bars, iron rods & angles", "gst_rate": 18},
    {"code": "3917", "description": "PVC pipes, plumbing tubes & pipe fittings", "gst_rate": 18},
    {"code": "3208", "description": "Paints, varnishes, primers & wall putty", "gst_rate": 18},
    {"code": "6907", "description": "Ceramic tiles, floor tiles & vitrified tiles", "gst_rate": 18},
    {"code": "8301", "description": "Padlocks, door locks & security hardware", "gst_rate": 18},
    {"code": "8205", "description": "Hand tools, wrenches, hammers & screwdrivers", "gst_rate": 18},
    {"code": "8708", "description": "Auto spare parts, brake pads & vehicle accessories", "gst_rate": 28},
    {"code": "4011", "description": "New pneumatic tyres for cars, bikes & trucks", "gst_rate": 28},
    {"code": "2710", "description": "Engine oil, lubricants & grease", "gst_rate": 18},
    # Pharma & Medical
    {"code": "3004", "description": "Medicines, tablets, syrups & pharmaceuticals", "gst_rate": 12},
    {"code": "9018", "description": "Medical instruments, BP monitors & surgical tools", "gst_rate": 12},
    {"code": "3926", "description": "Plastic articles, phone cases & moulded goods", "gst_rate": 18},
    {"code": "4819", "description": "Cardboard boxes, cartons & packaging material", "gst_rate": 18},
    # Services (SAC 99xx)
    {"code": "998714", "description": "SAC: Repair & maintenance of computers, mobiles & electronics", "gst_rate": 18},
    {"code": "998719", "description": "SAC: General repair, installation & AMC services", "gst_rate": 18},
    {"code": "998314", "description": "SAC: Software development, IT consulting & SaaS", "gst_rate": 18},
    {"code": "998313", "description": "SAC: IT support, cloud hosting & managed services", "gst_rate": 18},
    {"code": "998221", "description": "SAC: Accounting, GST filing, audit & tax consultancy", "gst_rate": 18},
    {"code": "998361", "description": "SAC: Digital marketing, advertising & design services", "gst_rate": 18},
    {"code": "996511", "description": "SAC: Goods transport, courier & freight charges", "gst_rate": 5},
    {"code": "9954", "description": "SAC: Construction, civil work, plumbing & electrical contracting", "gst_rate": 18},
    {"code": "9963", "description": "SAC: Restaurant, catering & hotel accommodation", "gst_rate": 5},
    {"code": "9972", "description": "SAC: Commercial property rent & leasing", "gst_rate": 18},
]


def search_hsn_codes(query: str, limit: int = 12) -> list[dict[str, object]]:
    q = query.strip().lower()
    if not q:
        return HSN_DIRECTORY[:limit]

    results: list[dict[str, object]] = []
    seen: set[str] = set()
    tokens = [t for t in q.split() if t]

    for entry in HSN_DIRECTORY:
        code = str(entry["code"])
        desc = str(entry["description"]).lower()
        if q in code or all(tok in desc or tok in code for tok in tokens):
            results.append({**entry, "source": "gst_directory"})
            seen.add(code)
            if len(results) >= limit:
                return results

    # If user typed a numeric prefix/code, check official GSTN master list in validation.py
    if q.isdigit() and len(q) >= 2:
        for code in sorted(_known_hsn_sac_codes()):
            if code.startswith(q) and code not in seen:
                results.append(
                    {
                        "code": code,
                        "description": "Official GSTN Master HSN/SAC code",
                        "gst_rate": 18,
                        "source": "gstn_master",
                    }
                )
                seen.add(code)
                if len(results) >= limit:
                    return results

    # Optional live public HSN search fallback when local directory has few matches
    if len(results) < 4 and len(q) >= 3:
        try:
            resp = httpx.get(
                "https://services.gst.gov.in/commonservices/hsn/search/qsearch",
                params={"inputText": query.strip(), "selectedType": "byDesc", "category": "null"},
                timeout=2.5,
                headers={"User-Agent": "GlyteTech-ERP/1.0"},
            )
            if resp.status_code == 200:
                payload = resp.json()
                for row in (payload.get("data") or [])[:limit]:
                    code = str(row.get("c") or "").strip()
                    desc = str(row.get("n") or "").strip()
                    if code and desc and code not in seen:
                        results.append(
                            {
                                "code": code,
                                "description": desc,
                                "gst_rate": 18,
                                "source": "gst_portal",
                            }
                        )
                        seen.add(code)
                        if len(results) >= limit:
                            break
        except Exception:
            pass

    return results[:limit]
