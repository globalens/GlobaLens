"""Build the states and provinces of the place search from Natural Earth v5.1.2 (1:10m, admin 1).

public/place-names/regions.json holds the name, the country, and the smallest ring that fits each
region. The search box reads it when it opens. Other spellings are in regions-<script>.json, read
when someone first types in that script. apps/jobs/reader/area-names.json names GDELT's codes for
countries and regions, for the headlines in the worldwide search that name no town. The place names
themselves are made by gen-places.py, whose two lists tell this script which regions share a name
with a city or a town. Run that one first.

Input: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson
It is the file that packages/basemap/build/sources.json pins for the map.
Usage: python3 -I apps/web/scripts/gen-regions.py /path/to/ne_10m_admin_1_states_provinces.geojson
"""

import hashlib
import json
import math
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
if (
    hashlib.sha256(source).hexdigest()
    != "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5"
):
    raise SystemExit("unexpected Natural Earth states and provinces")
web = Path(__file__).resolve().parents[1]
folder = web / "public/place-names"
index = json.loads((web / "src/globe/place-index.json").read_text())
towns = json.loads((folder / "towns.json").read_text())

# A city that is chosen in the search gets a ring of 150 km (SEARCH_RADIUS_KM in geometry.ts).
CITY_RING_KM = 150
LANGUAGES = [
    *("de", "es", "fr", "pt", "ru", "zh", "ar", "bn", "el", "hi", "hu", "id", "it", "ja", "ko"),
    *("nl", "pl", "sv", "tr", "vi", "fa", "he", "uk", "ur", "zht"),
]
# These two and LETTERS below are as in gen-places.py. A script that runs with -I cannot import
# them.
SCRIPTS = {
    "LATIN": "latin",
    "CYRILLIC": "cyrillic",
    "GREEK": "greek",
    "ARABIC": "arabic",
    "HEBREW": "hebrew",
    "CJK": "han",
    "KATAKANA": "han",
    "HIRAGANA": "han",
    "HANGUL": "hangul",
    "DEVANAGARI": "devanagari",
    "BENGALI": "bengali",
}
LETTERS = str.maketrans({"ł": "l", "ø": "o", "đ": "d", "ı": "i", "æ": "ae", "œ": "oe"})

# Natural Earth gives each unit the zoom level at which a map has room for its name. Up to 9 the
# units are states, provinces and the like. These three countries follow at 10 and are kept as well.
LARGEST_LABEL = 9
ALSO = {"Dominican Republic", "El Salvador", "Burundi"}
# Units the size of a town or a small island, which say less than the places in them.
SKIPPED = {
    *("Aland", "American Samoa", "Azerbaijan", "Faroe Islands", "Nauru", "Norfolk Island"),
    *("Samoa", "The Bahamas", "Wallis and Futuna"),
}
SKIPPED_TYPES = {
    *("Highly Urbanized City", "Independent Component City", "Independent Municipality"),
    *("Urban county", "Special Municipality"),
}
# Slices of Vietnam that the file holds beside the provinces, one town of Manila, a base in
# Greenland, and small islands.
SKIPPED_UNITS = {
    *("Mandaluyong City", "Neutral Zone"),
    *("Đông Bắc", "Đồng Bằng Sông Hồng", "Đông Nam Bộ", "Pituffik", "Macquarie Island"),
    *("Jervis Bay Territory", "Nationalparken", "Lord Howe Island", "Dependencias Federales"),
}

# Our name for a unit, by its country and Natural Earth's `name`, where the English column is wrong,
# is an adjective, or is not what people write.
NAMES = {
    ("Belgium", "Brussels"): "Brussels-Capital Region",
    ("Brazil", "Distrito Federal"): "Federal District",
    ("Cambodia", "Kâmpóng Spœ"): "Kampong Speu",
    ("Colombia", "San Andrés y Providencia"): "San Andrés and Providencia",
    ("Czech Republic", "Středočeský"): "Central Bohemia",
    ("Czech Republic", "Jihočeský"): "South Bohemia",
    ("Czech Republic", "Jihomoravský"): "South Moravia",
    ("Czech Republic", "Moravskoslezský"): "Moravia-Silesia",
    ("Czech Republic", "Plzeňský"): "Plzeň",
    ("Denmark", "Hovedstaden"): "Capital Region of Denmark",
    ("Finland", "Finland Proper"): "Southwest Finland",
    ("France", "Nord"): "Nord",
    ("France", "Pyrénées-Atlantiques"): "Pyrénées-Atlantiques",
    ("Germany", "Bremen"): "Bremen",
    ("Greece", "Kentriki Makedonia"): "Central Macedonia",
    ("Greece", "Thessalia"): "Thessaly",
    ("Guyana", "Essequibo Islands-West Demerara"): "Essequibo Islands-West Demerara",
    ("Israel", "HaDarom"): "Southern District",
    ("Israel", "HaMerkaz"): "Central District",
    ("Israel", "HaZafon"): "Northern District",
    ("Kazakhstan", "Astana"): "Astana",
    ("Lebanon", "North Lebanon"): "North Lebanon",
    ("Lebanon", "South Lebanon"): "South Lebanon",
    ("Mali", "Sikasso"): "Sikasso",
    ("Mexico", "Distrito Federal"): "Mexico City",
    ("Morocco", "Fès - Boulemane"): "Fès-Boulemane",
    ("Morocco", "Souss - Massa - Draâ"): "Souss-Massa-Draâ",
    ("Panama", "Bocas del Toro"): "Bocas del Toro",
    ("Panama", "Ngöbe Buglé"): "Ngäbe-Buglé",
    ("Papua New Guinea", "North Solomons"): "Bougainville",
    ("Peru", "Cusco"): "Cusco",
    ("Peru", "Huánuco"): "Huánuco",
    ("Poland", "Kuyavian-Pomeranian"): "Kuyavia-Pomerania",
    ("Poland", "Lower Silesian"): "Lower Silesia",
    ("Poland", "Masovian"): "Masovia",
    ("Poland", "Podlachian"): "Podlaskie",
    ("Poland", "Pomeranian"): "Pomerania",
    ("Poland", "Silesian"): "Silesia",
    ("Poland", "Subcarpathian"): "Subcarpathia",
    ("Poland", "Warmian-Masurian"): "Warmia-Masuria",
    ("Poland", "West Pomeranian"): "West Pomerania",
    ("Russia", "Altay"): "Altai Krai",
    ("Russia", "Chechnya"): "Chechnya",
    ("Russia", "Chuvash"): "Chuvashia",
    ("Russia", "Crimea"): "Crimea",
    ("Russia", "Karachay-Cherkess"): "Karachay-Cherkessia",
    ("Russia", "Komi"): "Komi",
    ("Russia", "Mariy-El"): "Mari El",
    ("Russia", "North Ossetia"): "North Ossetia",
    ("Russia", "Sakha (Yakutia)"): "Sakha",
    ("Russia", "Tuva"): "Tuva",
    ("Russia", "Udmurt"): "Udmurtia",
    ("Russia", "Yevrey"): "Jewish Autonomous Oblast",
    ("Saudi Arabia", "Al Madinah"): "Medina",
    ("Saudi Arabia", "Makkah"): "Mecca",
    ("Sudan", "Western Darfur"): "West Darfur",
    ("Tajikistan", "Leninabad"): "Sughd",
    ("Tajikistan", "Tadzhikistan Territories"): "Districts of Republican Subordination",
    ("United States of America", "District of Columbia"): "District of Columbia",
    ("Venezuela", "Guárico"): "Guárico",
    ("Venezuela", "Vargas"): "Vargas",
}
# Natural Earth's English column names the old provinces of Madagascar.
OWN_NAME = {"Madagascar"}
SUFFIX = re.compile(
    r" (?:Prefecture|Economic Prefecture|Voivodeship|State|Zone|Province|Governorate|Comarca"
    r"|County)$"
)
PREFIX = re.compile(r"^(?:Emirate|Republic) of (?:the )?")

# Regions that people name and that the file holds only as a column of its smaller units: the
# country, the column, its value and our name. The number is the zoom level at which they would be
# named.
REGIONS = [
    *(
        ("Spain", "region", value, name, 6)
        for value, name in [
            ("Andalucía", "Andalusia"),
            ("Aragón", "Aragon"),
            ("Asturias", "Asturias"),
            ("Canary Is.", "Canary Islands"),
            ("Cantabria", "Cantabria"),
            ("Castilla y León", "Castile and León"),
            ("Castilla-La Mancha", "Castilla-La Mancha"),
            ("Cataluña", "Catalonia"),
            ("Extremadura", "Extremadura"),
            ("Foral de Navarra", "Navarre"),
            ("Galicia", "Galicia"),
            ("Islas Baleares", "Balearic Islands"),
            ("La Rioja", "La Rioja"),
            ("Madrid", "Madrid"),
            ("Murcia", "Murcia"),
            ("País Vasco", "Basque Country"),
            ("Valenciana", "Valencian Community"),
        ]
    ),
    *(
        ("Italy", "region", value, name, 6)
        for value, name in [
            ("Abruzzo", "Abruzzo"),
            ("Apulia", "Apulia"),
            ("Basilicata", "Basilicata"),
            ("Calabria", "Calabria"),
            ("Campania", "Campania"),
            ("Emilia-Romagna", "Emilia-Romagna"),
            ("Friuli-Venezia Giulia", "Friuli Venezia Giulia"),
            ("Lazio", "Lazio"),
            ("Liguria", "Liguria"),
            ("Lombardia", "Lombardy"),
            ("Marche", "Marche"),
            ("Molise", "Molise"),
            ("Piemonte", "Piedmont"),
            ("Sardegna", "Sardinia"),
            ("Sicily", "Sicily"),
            ("Toscana", "Tuscany"),
            ("Trentino-Alto Adige", "Trentino-Alto Adige"),
            ("Umbria", "Umbria"),
            ("Valle d'Aosta", "Aosta Valley"),
            ("Veneto", "Veneto"),
        ]
    ),
    *(
        ("France", "region", value, name, 6)
        for value, name in [
            ("Auvergne-Rhône-Alpes", "Auvergne-Rhône-Alpes"),
            ("Bourgogne-Franche-Comté", "Burgundy-Franche-Comté"),
            ("Bretagne", "Brittany"),
            ("Centre-Val de Loire", "Centre-Val de Loire"),
            ("Corse", "Corsica"),
            ("Grand Est", "Grand Est"),
            ("Hauts-de-France", "Hauts-de-France"),
            ("Normandie", "Normandy"),
            ("Nouvelle-Aquitaine", "Nouvelle-Aquitaine"),
            ("Occitanie", "Occitania"),
            ("Pays de la Loire", "Pays de la Loire"),
            ("Provence-Alpes-Côte-d'Azur", "Provence-Alpes-Côte d'Azur"),
            ("Île-de-France", "Île-de-France"),
        ]
    ),
    ("Belgium", "region", "Flemish", "Flanders", 7),
    ("Belgium", "region", "Walloon", "Wallonia", 7),
    ("Bosnia and Herzegovina", "region", "Repuplika Srpska", "Republika Srpska", 7),
    ("Iraq", "region", "Kurdistan", "Kurdistan Region", 6),
    ("Republic of Serbia", "geonunit", "Vojvodina", "Vojvodina", 7),
    ("Sudan", "region", "Darfur", "Darfur", 5),
    *(
        ("United Kingdom", "geonunit", name, name, 4)
        for name in ["England", "Scotland", "Wales", "Northern Ireland"]
    ),
    ("United Kingdom", "region", "Yorkshire and the Humber", "Yorkshire and the Humber", 7),
    *(
        ("United Kingdom", "region_sub", name, name, 6)
        for name in [
            *("Bedfordshire", "Berkshire", "Buckinghamshire", "Cambridgeshire", "Cheshire"),
            *("Cornwall", "Cumbria", "Derbyshire", "Devon", "Dorset", "East Sussex", "Essex"),
            *("Gloucestershire", "Greater Manchester", "Hampshire", "Herefordshire"),
            *("Hertfordshire", "Kent", "Lancashire", "Leicestershire", "Lincolnshire"),
            *("Merseyside", "Norfolk", "North Yorkshire", "Northamptonshire", "Northumberland"),
            *("Nottinghamshire", "Oxfordshire", "Rutland", "Shropshire", "Somerset"),
            *("South Yorkshire", "Staffordshire", "Suffolk", "Surrey", "Tyne and Wear"),
            *("Warwickshire", "West Midlands", "West Sussex", "West Yorkshire", "Wiltshire"),
            *("Worcestershire", "Fife"),
        ]
    ),
    ("United Kingdom", "region_sub", "Durham", "County Durham", 6),
    *(
        ("United Kingdom", "name", value, name, 6)
        for value, name in [
            ("Aberdeenshire", "Aberdeenshire"),
            ("Anglesey", "Anglesey"),
            ("Argyll and Bute", "Argyll and Bute"),
            ("Carmarthenshire", "Carmarthenshire"),
            ("Ceredigion", "Ceredigion"),
            ("Dumfries and Galloway", "Dumfries and Galloway"),
            ("Eilean Siar", "Outer Hebrides"),
            ("Fermanagh", "Fermanagh"),
            ("Gwynedd", "Gwynedd"),
            ("Highland", "Scottish Highlands"),
            ("Isle of Wight", "Isle of Wight"),
            ("Monmouthshire", "Monmouthshire"),
            ("Moray", "Moray"),
            ("Orkney", "Orkney"),
            ("Pembrokeshire", "Pembrokeshire"),
            ("Powys", "Powys"),
            ("Scottish Borders", "Scottish Borders"),
            ("Shetland Islands", "Shetland"),
        ]
    ),
]
# These have only the regions above, or are among them.
ONLY_REGIONS = {"United Kingdom", "Italy", "Spain"}
# One name for two or more units that the file keeps apart.
JOINED = {("Norway", "Nord-Trøndelag"): "Trøndelag", ("Norway", "Sør-Trøndelag"): "Trøndelag"}

# Names that say nothing without the word for what they are. "Central" alone is nine places and a
# word.
GENERIC = {
    *("capital", "central", "centre", "coast", "delta", "east", "eastern", "gulf", "littoral"),
    *("maritime", "mountain", "nord", "nord est", "nord ouest", "north", "north eastern"),
    *("north east", "north west", "northeastern", "northern", "northwest", "northwestern"),
    *("ouest", "plateau", "plateaux", "south east", "south west"),
    *("pool", "red sea", "rivers", "savanes", "south", "southern", "southwest", "sud", "sud est"),
    *("unity", "upper east", "upper west", "west", "west coast", "western", "lakes", "lac"),
}
# Region names that are also everyday words or first names. The search lists the region, but Enter
# searches the headlines, as for the towns in gen-places.py.
WORDS = {
    *("Afar", "Ain", "Alba", "Antique", "Aurora", "Bay", "Beni", "Bong", "Cher", "Chin", "Clare"),
    *(
        "Cordillera",
        "Donga",
        "Flores",
        "Gers",
        "Independencia",
        "Isabel",
        "Kef",
        "Lara",
    ),
    *(
        "Lot",
        "Manche",
        "Manus",
        "Mary",
        "Meta",
        "Midlands",
        "Miranda",
        "Mon",
        "Mono",
        "Oriental",
        "Oro",
    ),
    *("Para", "Pest", "Rivera", "Saga", "Santiago", "Valle", "Var", "Vas", "Victoria"),
}

# Spellings that are everyday words.
# A direction alone, or a word like "centre", "coast" and "capital", names no place in any language.
# Enter looks for headlines when somebody types nothing but such words ("norte", "la capitale").
# They are the words that the spellings of two or more provinces like "Northern District" share, and
# articles.
DIRECTIONS = """
al, ash, ar, el, la, le, les, du, de, des, dell, della, del, do, da, the, of, of the
north, northern, south, southern, east, eastern, west, western, central, centre, center, middle
upper, lower, capital, coast, coastal, littoral, plateau, plateaux, highlands, interior
northeast, northeastern, northwest, northwestern, southeast, southeastern, southwest
southwestern
norte, sur, sul, este, leste, oeste, oriental, occidental, ocidental, centro, litoral, noroeste
nordeste, noreste, sudeste, sureste, suroeste, sudoeste, septentrional, meridional, costa
altiplano
nord, sud, est, ouest, nordest, nord est, nord ouest, nordovest, sud est, sud ouest, sudest
sudovest
ovest, centrale, orientale, occidentale, settentrionale, meridionale, litorale, capitale, côte
norden, süden, süd, osten, ost, westen, zentral, mitte, küste, hauptstadt, noord, zuid, oost
midden
norra, södra, östra, västra, nordre, søndre, øst, vest, norr, söder, öster, väster, syd
północ, południe, wschód, zachód, północny, północna, północne, południowy, południowa
południowe
wschodni, wschodnia, wschodnie, zachodni, zachodnia, zachodnie, centralny, centralna, centralne
centru, centrală, central, sever, severní, jih, jižní, východ, východní, západ, západní, střední
észak, északi, dél, déli, kelet, keleti, nyugat, nyugati, közép, központi
kuzey, güney, doğu, batı, orta, merkez, başkent, kuzeybatı, kuzeydoğu, güneybatı, güneydoğu
utara, selatan, timur, barat, tengah, barat laut, timur laut, tenggara, barat daya, pusat
bắc, nam, đông, tây, phía bắc, phía nam, phía đông, phía tây, trung tâm, miền bắc, miền nam
đông bắc
tây bắc, đông nam, tây nam
север, юг, восток, запад, северный, северная, северное, южный, южная, южное, восточный
восточная
восточное, западный, западная, западное, центральный, центральная, центральное, центр, столица
північ, південь, схід, захід, північний, північна, південний, південна, східний, східна
західний
західна, центральний, центральна, исток, источни, источна, западни, јужни, јужна, северни
северна
βορράς, νότος, ανατολή, δύση, βόρεια, νότια, ανατολική, δυτική, κεντρική, κέντρο, πρωτεύουσα
شمال, جنوب, شرق, غرب, الشمال, الجنوب, الشرق, الغرب, الشمالية, الجنوبية, الشرقية, الغربية
شمالية, جنوبية, شرقية, غربية, الشمالي, الجنوبي, الشرقي, الغربي, الوسطى, وسط, الوسط, مركز, المركز
المركزية, العاصمة, الساحل, شمالی, جنوبی, شرقی, غربی, مشرق, مغرب, مشرقی, مغربی, مرکز, مرکزی, وسطی
دارالحکومت, پایتخت
צפון, דרום, מזרח, מערב, מרכז, הצפון, הדרום, המזרח, המערב, המרכז, צפוני, דרומי, מזרחי, מערבי
उत्तर, दक्षिण, पूर्व, पूरब, पश्चिम, उत्तरी, दक्षिणी, पूर्वी, पश्चिमी, मध्य, केंद्रीय, राजधानी
উত্তর, দক্ষিণ, পূর্ব, পশ্চিম, মধ্য, কেন্দ্রীয়, উত্তরাঞ্চল, দক্ষিণাঞ্চল
东, 南, 西, 北, 東, 中, 东部, 南部, 西部, 北部, 東部, 中部, 中央, 东北, 西北, 东南, 西南, 東北
東南, 北東, 北西, 南東
南西, 北方, 南方, 东方, 西方, 東方, 首都, 沿海, 高原
북부, 남부, 동부, 서부, 중부, 중앙, 북동, 북서, 남동, 남서, 북쪽, 남쪽, 동쪽, 서쪽, 수도
"""

# Spellings that are everyday words or names of people, as they are typed. The list shows the state,
# and Enter looks for headlines. They come from the words in headlines of 9 to 15 November 2026 that
# rarely stand near the state (research).
EVERYDAY = """
jewish, judische, diana, karen, zealand, zelanda, marche, acre, môn, vašington, bosnia, balkan, bale, lola, mara, herrera, vargas, cesar, césar
lori
kaja, duarte, valverde, henao, soriano, soriana, rayan, sacha, isabela, bolivar, dorel, orhun
saba, sava
falcon, seti, quiche, choco, sila, mila
atlantic, atlantico, atlántico, atlântico, atlantique, atlantik, nilo, amazon
red sea, mar rojo, mar vermelho, mar rosso, mer rouge, rotes meer, czerwone morze, biển đỏ
laut merah
nacional, lugar, queda, cortes, cortés, siga, marcas, portuguesa, liberdade, pescadores
hermanas
montaña, la montaña, madera, mayo, balé, volta, tigre, la estrella, beca, seno, foca, el oro
gracias a dios, abra, bahía, las naciones, das nações, libertador, loira, cabañas, cabanas
marché, les marchés, l'amour, campanie, bâle, corsé, eure, lacs, fédérale, federal, federale
des montagnes
metà, meta, somma, sensi, sind, jüdische, joodse, marken, vår, var, gäller, gård, karas, kara
karą
meci, mâine, artă, arta, albă, mie, montană, bie, ceară, milă, vár, fehér, kép, žalą, žala, šajā
jost
torba, sıla, siła, öğün, asam, saja, bóng, món, diễn biến, túy, tùy, tuý, tụy, tuy, kẹp, chửi
quân năm
во, од, гур, сила, пара, ваш, кювет, диана, мон, сум, шефа, кампания, мен, зала, боргу, туве
кара
юра, мета, бие, айти, мит, гаса, чин, нил, эдо, мара, лола
μπαλκάν, μετά, μετα, μόνο, μονο, παρά, πάρα, παρα, μπει, βόλτα, βολτα, όρο, σερ, μον, μέτα
الداخلية, أين, اين, تو, أن, إن, ان, أنه, إنه, كاف, الاستقلال, الجزيرة, لولا, ريان, صباح, إليه, امور, أمور
أمازون, ملاكي, لاند, عمران, شأن, أوهام, جرس, العصابة, البحر الأحمر, نوبل
اور, والے, سامنے, کپ, فوج, دو, این, آن, وار, شیر, آزاد, اقوام, آور, بالی
א, שר, טוב, טובה, רון, בנו, אסון, פרק, היו, עתיק, ים סוף
मिला, वार, पारा, मी, सारे, लारा, मेटा, আইন, মন, ها
中南, 独立, 獨立, 内地, 內地, 海岸, 大湾, 大灣, 亚马逊, 亞馬遜, 峡谷, 山谷, 河口, 大西洋, 赤道, 紅海
红海, 尼罗, 尼羅
メタ, モノ, チョコ, イモ, カレン, ローラ, ララ, ランド, メイン, ガール, サバ, アン, マラ, ミラ
두, 주, 경기, 우리, 보니, 오른, 메타, 상가, 판도, 홍해, 마라, 불구
"""
ORDINARY = GENERIC | {
    *("altiplano", "ambar", "bantam", "belga", "benefactor", "cote", "costa", "dali", "equator"),
    *(
        "equatorial",
        "federal",
        "humus",
        "interior",
        "lest",
        "maiden",
        "mora",
        "northeast",
        "occidental",
    ),
    *("midland", "meridional", "centrale", "southeast", "unite", "yeso"),
}

# The word for a unit, where Natural Earth has none or another one.
TYPES = {
    **dict.fromkeys(["Argentina", "Canada", "Kenya", "Laos", "Rwanda", "Saudi Arabia"], "Province"),
    **dict.fromkeys(
        ["Belarus", "Cameroon", "Chad", "Guinea", "Italy", "Morocco", "Myanmar"], "Region"
    ),
    **dict.fromkeys(["New Zealand", "Niger", "Spain"], "Region"),
    **dict.fromkeys(["Iraq", "Jordan", "Kuwait", "Syria"], "Governorate"),
    **dict.fromkeys(["Brazil", "Sudan"], "State"),
    **dict.fromkeys(["Ivory Coast", "Libya"], "District"),
    **dict.fromkeys(["Russia", "Ukraine"], "Oblast"),
    "Colombia": "Department",
}

# The territories that Natural Earth keeps as countries or marks with the highest zoom level.
TERRITORIES = {"Gaza Strip": "Palestine", "West Bank": "Palestine", "Somaliland": None}
# This region lies in Western Sahara, whose places GDELT keeps apart from Morocco. Its code does
# not.
NO_COUNTRY = {"Laâyoune - Boujdour - Sakia El Hamra"}
# Three districts of Puducherry are towns far away on other coasts.
LARGEST_PART = {"Puducherry"}

# One name, several places, and people mean this one. Without the entry Antioquia is Antakya in
# Turkey, Nara a town in Mali and Huila a province of Angola. In Arabic letters Punjab is the
# Pakistani one, because India writes its own in another script.
MEANT = {
    "Antioquia": ("Antioquia", "Colombia"),
    "Ararat": ("Ararat", "Armenia"),
    "Huila": ("Huila", "Colombia"),
    "Kurdistan": ("Kurdistan Region", "Iraq"),
    "Nara": ("Nara", "Japan"),
    "Zabul": ("Zabul", "Afghanistan"),
    "پنجاب": ("Punjab", "Pakistan"),
}

# A spelling of a region that is also a town's own name, and people mean the town: the capital of
# Espírito Santo, not the Portuguese for Victoria in Australia.
TOWNS_FIRST = {"Vitória"}

# Areas that people search for and that no list of states has. Each is a group of states, so its
# ring is computed like any other. Where the group is in two countries, or in dispute, the name
# stands alone (ADR-0044).
WIDER = {
    "Alsace": (
        "France",
        {"Bas-Rhin", "Haute-Rhin"},
        "Elsass|Alsacia|Alsazia",
    ),
    "Kashmir": (
        None,
        {"Azad Kashmir", "Jammu and Kashmir", "Ladakh", "Northern Areas"},
        "Kaschmir|Cachemire|Cachemira|Caxemira|Kaşmir|Kaszmir|Кашмир|Кашмір|كشمير|کشمیر|克什米尔|克什米爾|"
        "カシミール|카슈미르|कश्मीर|কাশ্মীর|Κασμίρ|קשמיר",
    ),
    "Donbas": (
        "Ukraine",
        {"Donets'k", "Luhans'k"},
        "Donbass|Donbás|Donbasz|Донбас|Донбасс|دونباس|دونباس|顿巴斯|頓巴斯|ドンバス|돈바스|डोनबास|Ντονμπάς|דונבאס",
    ),
    "Siberia": (
        "Russia",
        {"Altay", "Buryat", "Chita", "Gorno-Altay", "Irkutsk", "Kemerovo", "Khakass"}
        | {"Khanty-Mansiy", "Krasnoyarsk", "Novosibirsk", "Omsk", "Tomsk", "Tuva", "Tyumen'"}
        | {"Yamal-Nenets"},
        "Sibirien|Sibérie|Sibéria|Siberië|Syberia|Sibirya|Сибирь|Сибір|Сибир|سيبيريا|سیبری|سائبیریا|西伯利亚|"
        "西伯利亞|シベリア|시베리아|साइबेरिया|সাইবেরিয়া|Σιβηρία|סיביר",
    ),
    "Patagonia": (
        None,
        {"Neuquén", "Río Negro", "Chubut", "Santa Cruz", "Tierra del Fuego"}
        | {"Aisén del General Carlos Ibáñez del Campo", "Magallanes y Antártica Chilena"},
        "Patagonien|Patagonie|Patagônia|Patagonië|Patagonya|Патагония|Патагонія|باتاغونيا|پاتاگونیا|"
        "巴塔哥尼亚|巴塔哥尼亞|パタゴニア|파타고니아|Παταγονία|פטגוניה",
    ),
}
WIDER_IN = {
    "Alsace": {"France"},
    "Kashmir": {"India", "Pakistan"},
    "Donbas": {"Ukraine"},
    "Siberia": {"Russia"},
    "Patagonia": {"Argentina", "Chile"},
}
# Spellings that Natural Earth lacks. The regions made from smaller units have only these.
BY_HAND = {
    "Andalusia": (
        "Andalucía|Andalousie|Andalusien|Andaluzia|Andalusië|Andaluzja|Endülüs|Андалусия|"
        "Андалусія|Андалузия|أندلوسيا|الأندلس|اندلس|アンダルシア|安达卢西亚|安達魯西亞|"
        "안달루시아|अंडालूसिया|"
        "আন্দালুসিয়া|Ανδαλουσία|אנדלוסיה"
    ),
    "Aragon": (
        "Aragón|Aragona|Aragonien|Aragó|Арагон|أراغون|アラゴン|阿拉贡|阿拉貢|아라곤|Αραγονία|אראגון"
    ),
    "Asturias": (
        "Asturies|Asturien|Asturie|Astúrias|Asturië|Астурия|Астурія|أستورياس|"
        "アストゥリアス|阿斯图里亚斯|"
        "阿斯圖里亞斯|아스투리아스|Αστούριες|אסטוריאס"
    ),
    "Canary Islands": (
        "Islas Canarias|Canarias|Canaries|Îles Canaries|Kanarische Inseln|Kanaren|"
        "Isole Canarie|Canarie|Ilhas Canárias|Canárias|Canarische Eilanden|Wyspy Kanaryjskie|"
        "Kanarya Adaları|Канарские острова|Канары|Канарські острови|جزر الكناري|"
        "カナリア諸島|加那利群岛|"
        "加那利群島|카나리아 제도|कैनरी द्वीप|Κανάριες Νήσοι|Κανάρια Νησιά|האיים הקנריים"
    ),
    "Cantabria": (
        "Cantabrie|Kantabrien|Cantábria|Кантабрия|Кантабрія|كانتابريا|カンタブリア|"
        "坎塔布里亚|坎塔布里亞|"
        "칸타브리아|Κανταβρία|קנטבריה"
    ),
    "Castile and León": (
        "Castilla y León|Castille-et-León|Kastilien und León|Castiglia e León|Castela e Leão|"
        "Кастилия и Леон|Кастилія і Леон|قشتالة وليون|カスティーリャ・イ・レオン|"
        "卡斯蒂利亚-莱昂|卡斯蒂利亞-萊昂|"
        "카스티야 이 레온|Καστίλη και Λεόν|קסטיליה ולאון"
    ),
    "Castilla-La Mancha": (
        "Castile-La Mancha|Castille-La Manche|Kastilien-La Mancha|Castiglia-La Mancia|"
        "Castela-Mancha|Кастилия-Ла-Манча|Кастилія-Ла-Манча|قشتالة لامانتشا|"
        "カスティーリャ=ラ・マンチャ|"
        "卡斯蒂利亚-拉曼恰|卡斯蒂利亞-拉曼恰|카스티야라만차|Καστίλη-Λα Μάντσα|קסטיליה-לה מנצ'ה"
    ),
    "Catalonia": (
        "Cataluña|Catalunya|Catalogne|Katalonien|Catalogna|Catalunha|Catalonië|Katalonia|"
        "Katalonya|Katalánsko|Каталония|Каталонія|Каталуния|كتالونيا|قطالونيا|کاتالونیا|"
        "カタルーニャ|加泰罗尼亚|加泰隆尼亞|加泰羅尼亞|카탈루냐|कैटलोनिया|কাতালোনিয়া|"
        "Καταλονία|קטלוניה"
    ),
    "Extremadura": (
        "Estrémadure|Estremadura|Эстремадура|Естремадура|إكستريمادورا|エストレマドゥーラ|"
        "埃斯特雷马杜拉|"
        "埃斯特雷馬杜拉|에스트레마두라|Εξτρεμαδούρα|אקסטרמדורה"
    ),
    "Navarre": "Navarra|Nafarroa|Наварра|نافارا|ナバラ|纳瓦拉|納瓦拉|나바라|Ναβάρρα|נווארה",
    "Galicia": (
        "Galice|Galicien|Galizia|Galiza|Галисия|Галісія|غاليسيا|جليقية|ガリシア|加利西亚|"
        "加利西亞|갈리시아|"
        "Γαλικία|גליסיה"
    ),
    "Balearic Islands": (
        "Islas Baleares|Illes Balears|Baleares|Îles Baléares|Baléares|Balearen|"
        "Balearische Inseln|Isole Baleari|Baleari|Ilhas Baleares|Baleary|Balear Adaları|"
        "Балеарские острова|Балеарські острови|جزر البليار|バレアレス諸島|巴利阿里群岛|"
        "巴利阿里群島|발레아레스 제도|"
        "Βαλεαρίδες Νήσοι|Βαλεαρίδες|האיים הבלאריים"
    ),
    "Basque Country": (
        "País Vasco|Euskadi|Pays basque|Baskenland|Paesi Baschi|País Basco|Kraj Basków|"
        "Bask Bölgesi|Страна Басков|Країна Басків|إقليم الباسك|بلاد الباسك|バスク|バスク州|"
        "巴斯克|바스크|"
        "बास्क|Χώρα των Βάσκων|חבל הבסקים|ארץ הבסקים"
    ),
    "Valencian Community": (
        "Comunidad Valenciana|Comunitat Valenciana|Communauté valencienne|"
        "Valencianische Gemeinschaft|Comunità Valenciana|Валенсийское сообщество|Валенсія|"
        "منطقة بلنسية|バレンシア州|巴伦西亚自治区|발렌시아 지방|Βαλενθιανή Κοινότητα"
    ),
    "Abruzzo": (
        "Abruzzen|Abruzzes|Abruzos|Abruzja|Абруццо|أبروتسو|アブルッツォ|阿布鲁佐|阿布魯佐|"
        "아브루초|Αμπρούτσο|"
        "אברוצו"
    ),
    "Apulia": (
        "Puglia|Pouilles|Apulien|Apúlia|Апулия|Апулія|بوليا|プッリャ|プーリア|普利亚|"
        "普利亞|풀리아|Απουλία|"
        "פוליה"
    ),
    "Basilicata": (
        "Basilicate|Basilikata|Базиликата|Базиліката|بازيليكاتا|バジリカータ|巴西利卡塔|"
        "바실리카타|"
        "Βασιλικάτα|בזיליקטה"
    ),
    "Calabria": (
        "Calabre|Kalabrien|Calábria|Calabrië|Калабрия|Калабрія|كالابريا|カラブリア|"
        "卡拉布里亚|卡拉布里亞|"
        "칼라브리아|Καλαβρία|קלבריה"
    ),
    "Campania": (
        "Campanie|Kampanien|Campânia|Campanië|Кампания|Кампанія|كامبانيا|カンパニア|"
        "坎帕尼亚|坎帕尼亞|"
        "캄파니아|Καμπανία|קמפניה"
    ),
    "Emilia-Romagna": (
        "Émilie-Romagne|Emilia-Romaña|Emília-Romanha|Эмилия-Романья|Емілія-Романья|"
        "إميليا رومانيا|エミリア＝ロマーニャ|艾米利亚-罗马涅|艾米利亞-羅馬涅|"
        "에밀리아로마냐|Εμίλια-Ρομάνια|אמיליה-רומאניה"
    ),
    "Friuli Venezia Giulia": (
        "Friuli|Frioul-Vénétie Julienne|Friaul-Julisch Venetien|Friul-Venecia Julia|"
        "Фриули-Венеция-Джулия|فريولي فينيتسيا جوليا|フリウリ＝ヴェネツィア・ジュリア|"
        "弗留利-威尼斯朱利亚|프리울리베네치아줄리아|"
        "Φριούλι-Βενέτσια Τζούλια"
    ),
    "Lazio": (
        "Latium|Lacio|Lácio|Lacjum|Лацио|Лаціо|لاتسيو|ラツィオ|拉齐奥|拉齊奧|라치오|Λάτιο|לאציו"
    ),
    "Liguria": (
        "Ligurie|Ligurien|Ligúria|Лигурия|Лігурія|ليغوريا|リグーリア|利古里亚|利古里亞|"
        "리구리아|Λιγουρία|"
        "ליגוריה"
    ),
    "Lombardy": (
        "Lombardia|Lombardie|Lombardei|Lombardía|Lombardije|Lombardiya|Ломбардия|Ломбардія|"
        "لومبارديا|لومباردي|ロンバルディア|伦巴第|倫巴第|롬바르디아|लोम्बार्दी|Λομβαρδία|לומברדיה"
    ),
    "Marche": "Marken|Marcas|Les Marches|Марке|ماركي|マルケ|马尔凯|馬爾凱|마르케|Μάρκε|מארקה",
    "Molise": "Молизе|Молізе|موليزي|モリーゼ|莫利塞|몰리세|Μολίζε|מוליזה",
    "Piedmont": (
        "Piemonte|Piémont|Piemont|Пьемонт|П'ємонт|بييمونتي|بيدمونت|ピエモンテ|皮埃蒙特|피에몬테|"
        "Πεδεμόντιο|Πιεμόντε|פיימונטה"
    ),
    "Sardinia": (
        "Sardegna|Sardaigne|Sardinien|Cerdeña|Sardenha|Sardinië|Sardynia|Sardinya|Сардиния|"
        "Сардинія|سردينيا|سردانية|ساردنی|サルデーニャ|撒丁岛|撒丁|薩丁尼亞|사르데냐|"
        "सार्डिनिया|সার্ডিনিয়া|"
        "Σαρδηνία|סרדיניה"
    ),
    "Sicily": (
        "Sicilia|Sicile|Sizilien|Sicília|Sicilië|Sycylia|Sicilya|Сицилия|Сицилія|صقلية|سیسیل|"
        "シチリア|シチリア島|西西里|西西里岛|西西里島|시칠리아|सिसिली|সিসিলি|Σικελία|סיציליה"
    ),
    "Tuscany": (
        "Toscana|Toscane|Toskana|Toskania|Тоскана|توسكانا|توسکانی|トスカーナ|托斯卡纳|"
        "托斯卡納|토스카나|"
        "टस्कनी|তুস্কানি|Τοσκάνη|טוסקנה"
    ),
    "Trentino-Alto Adige": (
        "Trentin-Haut-Adige|Trentino-Südtirol|Südtirol|South Tyrol|Alto Adige|Trentino|"
        "Трентино-Альто-Адидже|Южный Тироль|ترينتينو ألتو أديجي|"
        "トレンティーノ＝アルト・アディジェ|特伦蒂诺-上阿迪杰|"
        "트렌티노알토아디제|Τρεντίνο-Άλτο Άντιτζε"
    ),
    "Umbria": (
        "Ombrie|Umbrien|Úmbria|Umbrië|Умбрия|Умбрія|أومبريا|ウンブリア|翁布里亚|翁布里亞|"
        "움브리아|Ούμπρια|"
        "אומבריה"
    ),
    "Aosta Valley": (
        "Valle d'Aosta|Vallée d'Aoste|Aostatal|Valle de Aosta|Валле-д'Аоста|فالي داوستا|"
        "ヴァッレ・ダオスタ|瓦莱达奥斯塔|발레다오스타|Κοιλάδα της Αόστα"
    ),
    "Veneto": "Vénétie|Venetien|Véneto|Венеция|Венето|فينيتو|ヴェネト|威尼托|베네토|Βένετο|ונטו",
    "Auvergne-Rhône-Alpes": (
        "Auvernia-Ródano-Alpes|Alvernia-Rodano-Alpi|Auvergne|Rhône-Alpes|"
        "Овернь — Рона — Альпы|أوفيرن رون ألب|オーヴェルニュ＝ローヌ＝アルプ|"
        "奥弗涅-罗讷-阿尔卑斯|오베르뉴론알프|"
        "Ωβέρνη-Ρον-Άλπεις"
    ),
    "Burgundy-Franche-Comté": (
        "Bourgogne-Franche-Comté|Burgundy|Bourgogne|Burgund|Borgoña|Borgogna|Franche-Comté|"
        "Бургундия — Франш-Конте|Бургундия|بورغوندي فرانش كونته|"
        "ブルゴーニュ＝フランシュ＝コンテ|勃艮第-弗朗什-孔泰|"
        "부르고뉴프랑슈콩테|Βουργουνδία-Φρανς-Κοντέ"
    ),
    "Brittany": (
        "Bretagne|Bretaña|Bretagna|Bretanha|Breizh|Bretania|Bretanya|Бретань|بريتاني|"
        "ブルターニュ|"
        "布列塔尼|브르타뉴|ब्रिटनी|Βρετάνη|ברטאן"
    ),
    "Centre-Val de Loire": (
        "Centro-Valle de Loira|Centro-Valle della Loira|Центр — Долина Луары|وسط وادي اللوار|"
        "サントル＝ヴァル・ド・ロワール|中央-卢瓦尔河谷|상트르발드루아르|"
        "Κέντρο-Κοιλάδα του Λίγηρα"
    ),
    "Corsica": (
        "Corse|Korsika|Córcega|Córsega|Korsyka|Корсика|كورسيكا|コルシカ|コルシカ島|科西嘉|"
        "科西嘉岛|科西嘉島|코르시카|"
        "कोर्सिका|Κορσική|קורסיקה"
    ),
    "Grand Est": (
        "Gran Este|Lorraine|Гранд-Эст|غراند إيست|グラン・テスト|大东部|그랑테스트|Γκραντ Εστ"
    ),
    "Hauts-de-France": (
        "Alta Francia|Picardy|Picardie|О-де-Франс|أو دو فرانس|オー＝ド＝フランス|上法兰西|"
        "오드프랑스|"
        "Ω-ντε-Φρανς"
    ),
    "Normandy": (
        "Normandie|Normandía|Normandia|Normandië|Normandiya|Нормандия|Нормандія|نورماندي|"
        "نورماندی|ノルマンディー|ノルマンディー地域圏|诺曼底|諾曼第|노르망디|नॉर्मैंडी|"
        "নরম্যান্ডি|Νορμανδία|נורמנדי"
    ),
    "Nouvelle-Aquitaine": (
        "Nueva Aquitania|Nuova Aquitania|Neu-Aquitanien|Aquitaine|New Aquitaine|"
        "Новая Аквитания|آكيتين الجديدة|ヌーヴェル＝アキテーヌ|新阿基坦|누벨아키텐|Νέα Ακουιτανία"
    ),
    "Occitania": (
        "Occitanie|Okzitanien|Occitânia|Окситания|أوكسيتانيا|オクシタニー|奥克西塔尼|"
        "옥시타니|Οξιτανία"
    ),
    "Pays de la Loire": (
        "Países del Loira|Paesi della Loira|Земли Луары|باي دو لا لوار|"
        "ペイ・ド・ラ・ロワール|卢瓦尔河地区|"
        "페이드라루아르|Περιφέρεια του Λίγηρα"
    ),
    "Provence-Alpes-Côte d'Azur": (
        "Provence|Provenza|Provença|Côte d'Azur|French Riviera|"
        "Прованс — Альпы — Лазурный Берег|Прованс|بروفنس ألب كوت دازور|"
        "プロヴァンス＝アルプ＝コート・ダジュール|"
        "普罗旺斯-阿尔卑斯-蓝色海岸|普罗旺斯|普羅旺斯|프로방스알프코트다쥐르|프로방스|"
        "Προβηγκία|פרובאנס"
    ),
    "Île-de-France": (
        "Isla de Francia|Ilha de França|Иль-де-Франс|Іль-де-Франс|إيل دو فرانس|"
        "イル＝ド＝フランス|"
        "イル・ド・フランス|法兰西岛|法蘭西島|일드프랑스|Ιλ-ντε-Φρανς|איל-דה-פראנס"
    ),
    "Flanders": (
        "Vlaanderen|Flandre|Flandres|Flandern|Flandes|Fiandre|Flandria|"
        "Фландрия|Фландрія|فلاندرز|フランドル|フランデレン|弗拉芒|佛兰德|法蘭德斯|플란데런|"
        "फ़्लैंडर्स|Φλάνδρα|פלנדריה"
    ),
    "Wallonia": (
        "Wallonie|Wallonien|Valonia|Vallonia|Valônia|Wallonië|Walonia|Валлония|Валлонія|"
        "والونيا|ワロン|ワロニー|瓦隆|瓦隆尼亞|왈롱|Βαλλονία|ואלוניה"
    ),
    "Republika Srpska": (
        "Republic of Srpska|Republik Srpska|República Srpska|Република Српска|"
        "Республика Сербская|Республіка Сербська|جمهورية صرب البوسنة|スルプスカ共和国|"
        "塞族共和国|塞族共和國|"
        "스릅스카 공화국|Σερβική Δημοκρατία|הרפובליקה הסרבית"
    ),
    "Kurdistan Region": (
        "Iraqi Kurdistan|Kurdistan irakien|Kurdistán iraquí|Autonome Region Kurdistan|"
        "Irak Kürdistanı|Иракский Курдистан|Іракський Курдистан|إقليم كردستان|كردستان العراق|"
        "کردستان عراق|クルディスタン地域|伊拉克库尔德斯坦|伊拉克庫德斯坦|쿠르디스탄 지역|"
        "इराक़ी कुर्दिस्तान|"
        "Ιρακινό Κουρδιστάν|כורדיסטן העיראקית"
    ),
    "Vojvodina": (
        "Voïvodine|Voivodina|Wojwodina|Vajdaság|Војводина|Воеводина|Воєводина|فويفودينا|"
        "ヴォイヴォディナ|伏伊伏丁那|보이보디나|Βοϊβοντίνα|וויבודינה"
    ),
    "Darfur": (
        "Darfour|Dárfur|Дарфур|دارفور|ダルフール|达尔富尔|達佛|다르푸르|दारफ़ुर|দারফুর|Νταρφούρ|דארפור"
    ),
    "England": (
        "Angleterre|Inglaterra|Inghilterra|Engeland|Anglia|İngiltere|Inggris|Англия|Англія|"
        "إنجلترا|انگلستان|انگلینڈ|イングランド|英格兰|英格蘭|잉글랜드|इंग्लैंड|इंग्लंड|"
        "ইংল্যান্ড|Αγγλία|"
        "אנגליה"
    ),
    "Scotland": (
        "Écosse|Escocia|Schottland|Scozia|Escócia|Schotland|Szkocja|İskoçya|Skotsko|"
        "Skottland|Skotlandia|Шотландия|Шотландія|Шотландија|اسكتلندا|اسکاتلند|اسکاٹ لینڈ|"
        "スコットランド|苏格兰|蘇格蘭|스코틀랜드|स्कॉटलैंड|স্কটল্যান্ড|Σκωτία|סקוטלנד"
    ),
    "Wales": (
        "Cymru|Pays de Galles|Gales|Galles|País de Gales|Walia|Galler|Уэльс|Вельс|Велс|ويلز|"
        "ولز|ویلز|ウェールズ|威尔士|威爾斯|웨일스|वेल्स|ওয়েলস|Ουαλία|ויילס"
    ),
    "Northern Ireland": (
        "Irlande du Nord|Irlanda del Norte|Nordirland|Irlanda del Nord|Irlanda do Norte|"
        "Noord-Ierland|Irlandia Północna|Kuzey İrlanda|Северная Ирландия|Північна Ірландія|"
        "أيرلندا الشمالية|ایرلند شمالی|شمالی آئرلینڈ|北アイルランド|北爱尔兰|北愛爾蘭|"
        "북아일랜드|उत्तरी आयरलैंड|"
        "উত্তর আয়ারল্যান্ড|Βόρεια Ιρλανδία|צפון אירלנד"
    ),
    "Crimea": (
        "Krim|Krym|Crimée|Criméia|Kırım|Крым|Крим|القرم|کریمه|کریمیا|"
        "クリミア|クリミア半島|克里米亚|克里米亞|크림|크림반도|크리미아|क्रीमिया|ক্রিমিয়া|"
        "Κριμαία|קרים"
    ),
    # Other names in use for units that the file spells one way.
    "Balochistan": "Baluchistan",
    "Chechnya": "Chechen Republic",
    "Inner Mongolia": "Nei Mongol",
    "Kayin": "Karen State",
    "Mecca": "Makkah",
    "Medina": "Madinah",
    "Melaka": "Malacca",
    "New York": "New York State",
    "Newfoundland and Labrador": "Newfoundland",
    "Odisha": "Orissa",
    "Virginia": "فيرجينيا",
    "West Virginia": "فيرجينيا الغربية",
    "Puducherry": "Pondicherry",
    "Rakhine": "Arakan",
    "Sakha": "Yakutia|Якутия",
    "Tibet": "Xizang",
}


def script_of(spelling):
    letter = next((c for c in spelling if c.isalpha()), None)
    return letter and SCRIPTS.get(unicodedata.name(letter, "").split(" ")[0])


def fold(text):
    """Without accents, apostrophes and case, as the site compares names (places.ts)."""
    text = unicodedata.normalize("NFKD", text).casefold()
    text = "".join(c for c in text if not unicodedata.combining(c) and c not in "'’‘ʼʻ`.")
    text = text.translate(LETTERS)
    return re.sub(r"[\s,()-]+", " ", text).strip()


# ---------------------------------------------------------------------------------------- rings


def vector(longitude, latitude):
    lon, lat = math.radians(longitude), math.radians(latitude)
    return (math.cos(lat) * math.cos(lon), math.cos(lat) * math.sin(lon), math.sin(lat))


def unit_vector(v):
    length = math.sqrt(sum(c * c for c in v))
    return tuple(c / length for c in v) if length else v


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def ball(points):
    """The middle and the radius in km of the smallest ring around points on the globe.

    Two or three of the points lie on that ring. Start with two, and while a point is outside, add
    the farthest one and find the smallest ring around the few that are left."""
    held = points[:2]
    while True:
        best = None
        for few in (*combinations(held, 2), *combinations(held, 3)):
            if len(few) == 2:
                centre = unit_vector([a + b for a, b in zip(*few, strict=True)])
            else:
                (ax, ay, az), (bx, by, bz) = (
                    [q - p for p, q in zip(few[0], other, strict=True)] for other in few[1:]
                )
                centre = unit_vector((ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx))
                if dot(centre, few[0]) < 0:
                    centre = tuple(-c for c in centre)
            reach = min(dot(centre, point) for point in held)
            if min(dot(centre, point) for point in few) <= reach + 1e-12 and (
                best is None or reach > best[1]
            ):
                best = centre, reach, few
        centre, reach, few = best
        far = min(points, key=lambda point: dot(centre, point))
        if dot(centre, far) >= reach - 1e-12:
            return centre, 6371 * math.acos(max(-1, min(1, reach)))
        held = [*few, far]


def corners(points):
    """The points that can lie on the smallest ring: the hull, seen flat from the middle of them."""
    middle = [sum(p[i] for p in points) for i in range(3)]
    length = math.sqrt(sum(c * c for c in middle)) or 1
    mx, my, mz = (c / length for c in middle)
    flat = math.hypot(mx, my) or 1
    east, north = (-my / flat, mx / flat, 0), (-mz * mx / flat, -mz * my / flat, flat)
    # In a stereographic view, circles on the globe are circles, so nothing inside the hull matters
    # by more than its curve, and a ring of a few hundred kilometres is nearly flat.
    seen = {}
    for p in points:
        scale = 2 / (1 + p[0] * mx + p[1] * my + p[2] * mz)
        seen[
            (
                scale * sum(a * b for a, b in zip(p, east, strict=True)),
                scale * sum(a * b for a, b in zip(p, north, strict=True)),
            )
        ] = p
    order = sorted(seen)
    if len(order) < 3:
        return list(seen.values())

    def half(run):
        hull = []
        for q in run:
            while (
                len(hull) > 1
                and (hull[-1][0] - hull[-2][0]) * (q[1] - hull[-2][1])
                - (hull[-1][1] - hull[-2][1]) * (q[0] - hull[-2][0])
                <= 0
            ):
                hull.pop()
            hull.append(q)
        return hull

    return [seen[q] for q in {*half(order), *half(order[::-1])}]


def area(ring):
    total = 0
    for (x1, y1, *_), (x2, y2, *_) in zip(ring, [*ring[1:], ring[0]], strict=True):
        total += math.radians(x2 - x1) * (
            2 + math.sin(math.radians(y1)) + math.sin(math.radians(y2))
        )
    return abs(total) / 2 * 6371**2


def ring_around(features):
    """The middle and the radius of the ring that fits a region.

    Far specks do not count: Easter Island is part of Valparaíso, and the last Aleutians would put
    the middle of Alaska in the sea. A part of the region stays out when it is less than 5% of the
    whole and would make the ring more than 15% larger. The Florida Keys stay in."""
    parts = []
    for feature in features:
        shape = feature["geometry"]
        for polygon in (
            [shape["coordinates"]] if shape["type"] == "Polygon" else shape["coordinates"]
        ):
            parts.append((area(polygon[0]), [vector(*point[:2]) for point in polygon[0]]))
    parts.sort(key=lambda part: -part[0])
    if features[0]["properties"]["name"] in LARGEST_PART:
        parts = parts[:1]
    whole = sum(size for size, _ in parts)
    main = [point for size, points in parts if size >= 0.05 * whole for point in points]
    centre, radius = ball(corners(main))
    largest = 1.15 * radius
    for size, points in parts:
        if size >= 0.05 * whole:
            continue
        reach = max(
            6371 * math.acos(max(-1, min(1, sum(c * p for c, p in zip(centre, q, strict=True)))))
            for q in points
        )
        if reach <= radius:
            continue
        wider = corners(main + points)
        if reach > 2 * largest:
            continue
        new_centre, new_radius = ball(wider)
        if new_radius <= largest:
            main, centre, radius = wider, new_centre, new_radius
    x, y, z = centre
    return math.degrees(math.atan2(y, x)), math.degrees(math.asin(z)), radius


# ---------------------------------------------------------------------------------------- names

country_names = {code: name for name, code in index["countries"].items() if code}
features = json.loads(source)["features"]


# GDELT writes the FIPS code of the country at the start of its code for a region. Where that is not
# the code of the country in which Natural Earth puts the region, our sources disagree (ADR-0044).
# Two kinds of code are plain mistakes: a digit, and for the districts of Serbia the code of
# whichever neighbour is near.
def code_of(unit):
    code = unit["gns_adm1"] or unit["fips"] or ""
    return code[:2] if code[:2].isalpha() and unit["admin"] != "Republic of Serbia" else None


codes = defaultdict(Counter)
for feature in features:
    unit = feature["properties"]
    if code := code_of(unit):
        codes[unit["iso_a2"]][code] += 1


def country_of(unit):
    if unit["admin"] in TERRITORIES:
        return TERRITORIES[unit["admin"]]
    if unit["name"] in NO_COUNTRY:
        return None
    code = code_of(unit)
    if code and code != codes[unit["iso_a2"]].most_common(1)[0][0]:
        return None
    return country_names.get(unit["iso_a2"])


def english(unit):
    name = NAMES.get((unit["admin"], unit["name"]))
    if name:
        return name
    name = unit["name"] if unit["admin"] in OWN_NAME else unit["name_en"] or unit["name"]
    if unit["admin"] == "Japan":
        name = "".join(
            c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c)
        )
    name = PREFIX.sub("", name.replace("’", "'"))
    short = SUFFIX.sub("", name)
    # "State of Mexico" and the "Free State" keep the word.
    return name if short in {"Free"} else short


def spellings(units):
    """Every other spelling in Natural Earth, for a region that is one unit there. Two more columns,
    name_alt and woe_name, hold names of other regions: Chukotka for Sakha, Nairobi for a
    province."""
    found = []
    for unit in units:
        for key in ["name", "name_en", "name_local", *("name_" + code for code in LANGUAGES)]:
            found += re.split(r"[|;/]", unit.get(key) or "")
    return [re.split(r"[,،(]", unicodedata.normalize("NFC", name))[0].strip() for name in found]


groups = {}  # (admin, name): [label, units, spellings]
for feature in features:
    unit = feature["properties"]
    admin = unit["admin"]
    for country, column, value, name, label in REGIONS:
        if admin == country and unit[column] == value:
            groups.setdefault((admin, name), [label, [], True])[1].append(feature)
    if admin in TERRITORIES:
        groups[(admin, admin)] = [6, [feature], False]
        continue
    kept = unit["min_label"] <= LARGEST_LABEL or admin in ALSO
    if not kept or admin in SKIPPED | ONLY_REGIONS or not unit["name"]:
        continue
    if unit["type_en"] in SKIPPED_TYPES or unit["name"] in SKIPPED_UNITS:
        continue
    if admin == "France" and unit["type_en"] != "Metropolitan department":
        continue
    name = JOINED.get((admin, unit["name"])) or english(unit)
    group = groups.setdefault((admin, name), [unit["min_label"], [], False])
    group[0] = min(group[0], unit["min_label"])
    group[1].append(feature)
for name, (_, parts, _) in WIDER.items():
    units = [
        f
        for f in features
        if f["properties"]["admin"] in WIDER_IN[name] and f["properties"]["name"] in parts
    ]
    if missing := parts - {f["properties"]["name"] for f in units}:
        raise SystemExit(f"{name} lacks {sorted(missing)}")
    groups[(name, name)] = [6, units, True]
unmatched = {row[3] for row in REGIONS} - {name for _, name in groups}
if unmatched:
    raise SystemExit(f"no unit makes up {sorted(unmatched)}")


def absolute(axis):
    """The coordinates of the cities, which place-index.json holds as offsets within a time zone."""
    origins = {}
    for region, value in zip(index["region"], index[axis], strict=True):
        yield value + origins[region] if region in origins else value
        origins.setdefault(region, value // 1000 * 1000)


# Every city and town: its name, its country, and where it is.
places = defaultdict(list)
for name, region, *spot in zip(
    index["name"], index["region"], absolute("longitude"), absolute("latitude"), strict=True
):
    places[fold(name), index["regions"][region][0]].append((*spot, None))
for name, country, area_name, *spot in zip(
    *(towns[key] for key in ["name", "country", "area", "longitude", "latitude"]), strict=True
):
    area_name = towns["areas"][area_name] if area_name >= 0 else None
    places[fold(name), towns["countries"][country]].append((*spot, area_name))


# A shared link names a state by a code: ISO 3166-2 where the file has one for this unit alone, and
# else the country's letters with our name. The page looks the code up here, so a link can write no
# text into it.
iso = Counter(feature["properties"]["iso_3166_2"] for feature in features)


def link_code(units, name):
    unit = units[0]["properties"]
    letters = re.sub(r"[^A-Z0-9]+", "-", fold(name).upper()).strip("-")
    # A region that names no country names none in its link either.
    if name in WIDER or not country_of(unit):
        return f"XX-{letters}"
    code = unit["iso_3166_2"] if len(units) == 1 else ""
    if len(units) > 1 and unit["region_cod"] and unit["admin"] in {"France", "Italy", "Spain"}:
        code = unit["region_cod"].strip().replace(".", "-")
    if re.fullmatch(r"[A-Z]{2}-[A-Z0-9]{1,3}", code) and iso[code] < 2:
        return code
    return f"{unit['iso_a2'] if unit['iso_a2'].isalpha() else 'XX'}-{letters}"


def apart(a, b):
    return 6371 * math.acos(max(-1, min(1, sum(x * y for x, y in zip(a, b, strict=True)))))


WHOLE = (" Krai", " Oblast", " Okrug", "Crimea")
rows = []
for (admin, name), (label, units, by_hand) in groups.items():
    first = units[0]["properties"]
    country = country_of(first)
    longitude, latitude, radius = ring_around(units)
    kind = TYPES.get(admin) or re.split(r"[|]", first["type_en"] or "")[0].split(" ")[-1]
    if kind == "Territory" or not kind:
        kind = "Region"
    same = [
        (apart(vector(longitude, latitude), vector(lon / 1000, lat / 1000)), area_name)
        for lon, lat, area_name in places.get((fold(name), country), [])
    ]
    # The ring of a city shows the whole of a small region around it, so "Bern, Switzerland" once.
    if any(distance + radius <= CITY_RING_KM for distance, _ in same):
        continue
    # "Northern District" has its kind already.
    bare_name = fold(name)
    has_kind = bare_name.endswith(" district") and bare_name.removesuffix(" district") in GENERIC
    generic = fold(name) in GENERIC or has_kind
    if name in WIDER:
        kind, country = "", WIDER[name][0]
    elif generic and not has_kind:
        name, kind = f"{name} {kind}", ""
    elif kind == "Oblast":
        # "Leningrad Oblast" is what people write, and the republics have names of their own.
        kind = (
            ""
            if first["type_en"] not in {"Region", "Municipality", None} or name.endswith(WHOLE)
            else kind
        )
    elif all(distance > radius and area_name for distance, area_name in same):
        # A town in another state is shown with that state: "Virginia, Minnesota, United States". A
        # city keeps its short name, as in the headings, so there the state has the word:
        # "Washington State".
        kind = ""
    rows.append(
        {
            "name": name,
            "kind": kind,
            "code": link_code(units, name),
            "country": country,
            "longitude": round(longitude, 2),
            "latitude": round(latitude, 2),
            "radius": max(30, math.ceil(radius / 10) * 10),
            "label": label,
            "generic": generic,
            "rank": first["labelrank"],
            "spellings": [*([] if by_hand else spellings([unit["properties"] for unit in units]))],
        }
    )
rows.sort(
    key=lambda row: (row["label"], row["rank"], -row["radius"], row["name"], row["country"] or "")
)
shown = Counter((row["name"], row["kind"], row["country"]) for row in rows)
if twice := [row for row, count in shown.items() if count > 1]:
    raise SystemExit(f"listed twice: {twice}")
if twice := [code for code, count in Counter(row["code"] for row in rows).items() if count > 1]:
    raise SystemExit(f"one code for two regions: {twice}")

TYPE_WORDS = re.compile(
    r"^(?:ولاية|محافظة|مقاطعة|إقليم|منطقة|إمارة|استان|ایالت|ولایت|صوبہ|جمهورية|מחוז|מדינת|נפת|штат|провинция|провінція|"
    r"область|республика|республіка|префектура|кантон|département d[eu]s? |département de l'|"
    r"provincia d[ei]l? |província d[eo] |provincia |provinz |provinsi |prowincja |"
    r"prefectura de |präfektur |"
    r"préfecture d[e'] ?|prefektura |prefektur |estado d[eo] |estado |état d[eu] |"
    r"région d[eu] |region |"
    r"departamento d[eo] |departament |kanton |canton d[eu] |cantón de |oblast )\s*|"
    r"\s*(?:صوبہ|اوبلاست|پریفیکچر|प्रांत|राज्य|प्रीफेक्चर|ओब्लास्ट|प्रान्त|প্রদেশ|রাজ্য|ওব্লাস্ট|প্রশাসনিক অঞ্চল|"
    r" область| край| [Pp]rovincie| megye| tartomány| ili| län| prefektur| prefektúra)$|"
    r"(?<=..)(?:维吾尔自治区|维吾尔自治區|維吾爾自治區|壮族自治区|壯族自治區|回族自治区|回族自治區|自治区|自治區|自由州|特別行政區|"
    r"共和国|共和國|州|省|府|県|邦|주|도|성|현|부)$"
)


def other_names(row, taken):
    """Other spellings of one region, by script. `taken` holds the main names of everything else."""
    main = fold(row["name"])
    seen, found = {main}, {}
    by_hand = (BY_HAND.get(row["name"]) or WIDER.get(row["name"], ("",))[-1]).split("|")
    for name in [*by_hand, *row["spellings"]]:
        script = script_of(name)
        if not script or name.endswith("."):
            continue
        # "Este" and "東部" are words. A province with no other name keeps its spellings of two
        # words.
        bare = [] if row["generic"] else [TYPE_WORDS.sub("", name).strip()]
        if row["generic"] and " " not in name:
            continue
        for spelling in dict.fromkeys([*bare, name]):
            folded = fold(spelling)
            if not folded or folded in seen or folded in taken or folded in ORDINARY:
                continue
            # "Provincia de Córdoba" is found by its last word, and a two-letter code is no name.
            if re.search(r"[0-9)/:]", spelling) or (
                name not in by_hand
                and script == "latin"
                and (len(folded) < 4 or f" {main} " in f" {folded} ")
            ):
                continue
            seen.add(folded)
            found.setdefault(script, []).append(spelling)
    return found


def as_list(text):
    """The words of a block above, each once and as the page compares them."""
    return sorted(
        {unicodedata.normalize("NFC", w).lower() for w in re.split(r"[,\n]\s*", text.strip())}
    )


def write(name, value):
    """One entry on a line, so that a change shows as the lines it touches."""
    text = json.dumps(value, ensure_ascii=False, separators=(",\n", ":"))
    (folder / f"{name}.json").write_text(text + "\n")


names = {fold(row["name"]) for row in rows}
if unused := {fold(word) for word in WORDS} - names:
    raise SystemExit(f"no region has the name {sorted(unused)}")
if unused := set(BY_HAND) - {row["name"] for row in rows}:
    raise SystemExit(f"no region has the name {sorted(unused)}")
taken = {fold(name) for name in [*index["name"], *index["countries"], *TOWNS_FIRST]} | names
countries = sorted({row["country"] for row in rows if row["country"]})
at = {(row["name"], row["country"]): i for i, row in enumerate(rows)}
write(
    "regions",
    {
        "countries": countries,
        # "Eastern Province" is in five countries, so Enter goes to none of them. There is only one
        # Rivers State.
        "words": sorted(
            {word.casefold() for word in WORDS}
            | set(as_list(EVERYDAY))
            | {
                name
                for name, count in Counter(row["name"].casefold() for row in rows).items()
                if count > 1
                and any(row["name"].casefold() == name for row in rows if row["generic"])
            }
        ),
        "directions": as_list(DIRECTIONS),
        "meant": {fold(typed): at[place] for typed, place in MEANT.items()},
        # The first ones are as well known as a large city, and the list shows them beside those.
        "major": sum(row["label"] <= 5 for row in rows),
        # The next ones, a third of all, still come before a town of the same name.
        "known": sum(row["label"] <= 6.6 for row in rows),
        "name": [row["name"] for row in rows],
        "kind": [row["kind"] for row in rows],
        "code": [row["code"] for row in rows],
        "country": [countries.index(row["country"]) if row["country"] else -1 for row in rows],
        "longitude": [round(row["longitude"] * 100) for row in rows],
        "latitude": [round(row["latitude"] * 100) for row in rows],
        "radius": [row["radius"] for row in rows],
    },
)
found = [other_names(row, taken) for row in rows]
for script in sorted(set(SCRIPTS.values())):
    write("regions-" + script, ["|".join(spelled.get(script, [])) for spelled in found])

# ------------------------------------------------------------------------------------- GDELT codes

# Codes that Natural Earth's states and provinces do not carry (packages/basemap/build/keys.ts has
# the same exceptions for the map).
AREAS = {
    **{"AA": "Aruba", "AY": "Antarctica", "BD": "Bermuda", "CJ": "Cayman Islands"},
    **{
        "CW": "Cook Islands",
        "FK": "Falkland Islands",
        "FO": "Faroe Islands",
        "FP": "French Polynesia",
        "GI": "Gibraltar",
    },
    **{"GK": "Guernsey", "GP": "Guadeloupe", "GQ": "Guam", "GZ": "Gaza Strip", "HK": "Hong Kong"},
    **{"IM": "Isle of Man", "JE": "Jersey", "MB": "Martinique", "MC": "Macao", "MF": "Mayotte"},
    **{"MN": "Monaco", "MV": "Maldives", "NC": "New Caledonia", "NF": "Norfolk Island"},
    **{
        "NU": "Nicaragua",
        "RB": "Serbia",
        "RE": "Réunion",
        "RI": "Serbia",
        "RM": "Marshall Islands",
    },
    **{"RN": "Saint Martin", "RQ": "Puerto Rico", "SH": "Saint Helena", "SN": "Singapore"},
    **{
        "SV": "Svalbard",
        "TN": "Tonga",
        "TV": "Tuvalu",
        "USPR": "Puerto Rico",
        "VI": "British Virgin Islands",
    },
    **{"VQ": "United States Virgin Islands", "WI": "Western Sahara"},
    **{"VT": "Vatican City", "WE": "West Bank", "YI": "Serbia and Montenegro"},
}
SPAIN = {
    **{"Islas Baleares": "SP07", "La Rioja": "SP27", "Madrid": "SP29", "Murcia": "SP31"},
    **{"Foral de Navarra": "SP32", "Asturias": "SP34", "Cantabria": "SP39", "Andalucía": "SP51"},
    **{"Aragón": "SP52", "Canary Is.": "SP53", "Castilla-La Mancha": "SP54"},
    **{"Castilla y León": "SP55", "Cataluña": "SP56", "Extremadura": "SP57", "Galicia": "SP58"},
    **{"País Vasco": "SP59", "Valenciana": "SP60"},
}
in_english = {
    (country, value): name for country, column, value, name, _ in REGIONS if column == "region"
}
owners = defaultdict(Counter)
carried = defaultdict(set)
for feature in features:
    unit = feature["properties"]
    if owner := code_of(unit):
        owners[owner][country_names.get(unit["iso_a2"])] += 1
    if not unit["name"]:
        continue
    name, country = english(unit), country_of(unit)
    code = unit["gns_adm1"] or unit["fips"]
    if unit["admin"] == "United States of America":
        code = "US" + unit["postal"]
    elif unit["admin"] == "Spain":
        code = SPAIN.get(unit["region"])
    if unit["admin"] in {"Spain", "Italy"}:
        name = in_english.get((unit["admin"], unit["region"]), unit["region"])
    if code:
        carried[code].add(f"{name}, {country}" if country else name)
area_names = {code: name for code, names in owners.items() if (name := names.most_common(1)[0][0])}
# A code that several of today's regions share is an older, larger region: its country says enough.
area_names |= {code: min(names) for code, names in carried.items() if len(names) == 1}
area_names |= AREAS
(web.parent / "jobs/reader/area-names.json").write_text(
    json.dumps(area_names, ensure_ascii=False, indent=0, sort_keys=True) + "\n"
)
