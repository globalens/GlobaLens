"""Build the offline place index from Natural Earth v5.1.2 populated places (1:10m).

There are two lists. The cities (src/globe/place-index.json) name every area on the globe: they are
Natural Earth's 1:50m list, which the 1:10m file contains, with 362 more. The towns
(public/place-names/towns.json) are the rest. Only the search box knows them, and it reads that file
when it opens.

Other spellings are in public/place-names/, one file for the cities and one for the towns in each
script. The search box loads such files only when someone types in that script.

Input: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places.geojson
Usage: python3 -I apps/web/scripts/gen-places.py /path/to/ne_10m_populated_places.geojson
"""

import hashlib
import json
import math
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
if (
    hashlib.sha256(source).hexdigest()
    != "9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b"
):
    raise SystemExit("unexpected Natural Earth place catalogue")
OTHER_NAMES = ["NAME", "NAMEPAR", "NAMEALT", "NAMEASCII"]
for code in [
    "DE",
    "ES",
    "FR",
    "PT",
    "RU",
    "ZH",
    "AR",
    "BN",
    "EL",
    "HI",
    "HU",
    "ID",
    "IT",
    "JA",
    "KO",
    "NL",
    "PL",
    "SV",
    "TR",
    "VI",
    "FA",
    "HE",
    "UK",
    "UR",
    "ZHT",
]:
    OTHER_NAMES.append("NAME_" + code)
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
# Spellings that are everyday English words. Someone who types one means the word.
ORDINARY = {
    *("bale", "barrow", "bose", "brack", "canton", "caza", "grenade", "humus", "palmer"),
    *("pristine", "rest", "valence"),
    # And of towns.
    *("bogue", "circa", "come", "duma", "formerly proven", "hincha", "hive", "human", "magnesia"),
    *("polack", "proven", "rada", "rosette", "save", "soar", "sour", "tars", "tongue", "uranium"),
    # The Spanish name of Antakya. People mean the department in Colombia.
    "antioquia",
}
# Natural Earth lists these as other spellings of a city, but each is a town of its own.
OWN_TOWNS = {
    *("amravati", "ansan", "artigas", "concordia", "esperanza", "gisenyi", "jining", "kaabong"),
    *("klintsy", "kovel", "makale", "saint john", "san luis", "san martin", "tay ninh"),
    *("thai nguyen", "tumen", "vitoria"),
}

# Natural Earth counts more people in the smaller Suzhou, in Anhui. People mean the one in Jiangsu.
SMALLER = {("Suzhou", "Anhui"): ("Suzhou", "Jiangsu")}
# Natural Earth puts Prague in Chicago's time zone.
ZONES = {("Prague", "Czechia"): "Europe/Prague"}
# Natural Earth gives this city in Niger its capital's English name. Its other names say Maradi.
RENAMED = {(7.096, 13.492): "Maradi"}
# Natural Earth's list lacks these cities. Their name and place come from GDELT's gazetteer, as
# its files of 9 to 15 November 2026 give them, so a city and its headlines are at one point.
FROM_GDELT = {
    "Bakhmut": (38.0, 48.596),
    "Sloviansk": (37.59, 48.841),
    "Severodonetsk": (38.492, 48.948),
    "Izium": (37.249, 49.209),
    "Baalbek": (36.218, 34.006),
    "Ashdod": (34.681, 31.744),
    "Ashkelon": (34.572, 31.669),
    "Eilat": (34.948, 29.558),
    "Sderot": (34.597, 31.525),
    "Khan Yunis": (34.306, 31.34),
    "Rafah": (34.231, 31.329),
    "Deir al-Balah": (34.35, 31.418),
    "Jabalia": (34.484, 31.527),
    "Jenin": (35.301, 32.459),
    "Bethlehem": (35.204, 31.705),
    "Jericho": (35.46, 31.857),
    "Tulkarm": (35.029, 32.31),
    "Ajman": (55.444, 25.407),
    "Natanz": (51.927, 33.496),
    "Ayodhya": (82.2, 26.8),
    "Kannur": (75.365, 11.867),
    "Thrissur": (76.217, 10.517),
    "Cox's Bazar": (92.015, 21.584),
    "Saitama": (139.677, 35.896),
    "Pattaya": (100.883, 12.933),
    "Kidal": (1.408, 18.441),
    "Soweto": (27.867, -26.267),
    "Anaheim": (-117.915, 33.835),
    "Uvalde": (-99.786, 29.21),
    "El Alto": (-68.183, -16.483),
}
# Neither has these seven in that week. Their places are set by hand, to about a kilometre.
BY_HAND = {
    "Pokrovsk": (37.18, 48.28),
    "Avdiivka": (37.74, 48.14),
    "Tyre": (35.2, 33.27),
    "Netanya": (34.86, 32.33),
    "Bodrum": (27.43, 37.03),
    "Muzaffarabad": (73.47, 34.37),
    "Noida": (77.33, 28.58),
}
# A city carries the country that GDELT gives it, so that a heading and its headlines agree. These
# differ in Natural Earth. GDELT names no place at the two that have no country here. Checked in
# the files of 9 to 15 November 2026. One exception (ADR-0044): Palestinian cities say Palestine,
# as the United Nations lists them. GDELT says Israel for Gaza City and Hebron.
COUNTRIES = {
    ("Sevastopol", "Russia"): ("Ukraine", "UA"),
    ("Laayoune", "Morocco"): ("Western Sahara", "EH"),
    ("Hargeisa", "Somaliland"): ("Somalia", "SO"),
    ("Berbera", "Somaliland"): ("", ""),
    ("Bir Lehlou", "Western Sahara"): ("", ""),
    ("Kaédi", "Senegal"): ("Mauritania", "MR"),
    ("Fort-de-France", "France"): ("Martinique", "MQ"),
    ("Basse-Terre", "France"): ("Guadeloupe", "GP"),
    ("Saint-Denis", "France"): ("Réunion", "RE"),
}
# Everyday spellings that Natural Earth lacks, or has only in a longer form such as "תל אביב-יפו".
EVERYDAY = {
    "Tokyo": ["도쿄"],
    "New York City": ["न्यूयॉर्क"],
    "Moscow": ["मॉस्को"],
    "Paris": ["पेरिस"],
    "Bengaluru": ["बेंगलुरु"],
    "Washington": ["워싱턴", "华盛顿", "華盛頓", "ワシントン", "वॉशिंगटन", "וושינגטון"],
    "Pyongyang": ["평양"],
    "Tel Aviv": ["תל אביב"],
    "Minsk": ["Мінск"],
    "Mecca": ["مكة"],
    "Giza": ["الجيزة"],
    "Leeds": ["Λιντς"],
    "Aberdeen": ["Αμπερντίν"],
    "Palmyra": ["Palmira", "Palmyre", "Пальмира", "Пальміра", "پالمیرا"],
    "Stepanakert": ["Khankendi", "Xankəndi", "Ханкенди", "Ханкенді"],
}


# Other spellings of the cities that Natural Earth lacks (GDELT writes Latin letters only), and of
# Mansoura, whose translations there are those of another place. Written by hand.
BY_HAND_SPELLINGS = {
    "Bakhmut": (
        "Bachmut|Bakhmout|Bajmut|Bahmut|"
        "Artemivsk|Бахмут|Артемовск|Артёмовск|باخموت|בחמוט|바흐무트|バフムート|バフムト|"
        "巴赫穆特|Μπαχμούτ|"
        "बखमुत|बाखमुत|বাখমুত"
    ),
    "Sloviansk": (
        "Slowjansk|Slovjansk|"
        "Slavyansk|Slovyansk|Slaviansk|Слов'янськ|Славянск|سلوفيانسك|סלוביאנסק|슬로뱐스크|"
        "スロビャンスク|"
        "スラビャンスク|斯洛维扬斯克|斯拉維揚斯克|Σλαβιάνσκ|Σλοβιάνσκ|स्लोवियांस्क|স্লোভিয়ানস্ক"
    ),
    "Pokrovsk": (
        "Pokrowsk|Pokrovszk|پوکرووسک|کراسنوارمیسک|"
        "Krasnoarmiisk|Покровськ|Покровск|بوكروفسك|פוקרובסק|포크로우스크|ポクロフスク|"
        "ポクロウシク|波克罗夫斯克|"
        "Ποκρόβσκ|पोक्रोव्स्क|পোকরোভস্ক"
    ),
    "Avdiivka": (
        "Awdijiwka|"
        "Avdeevka|Avdeyevka|Авдіївка|Авдеевка|أفدييفكا|אבדייבקה|아우디이우카|아브디이우카|"
        "アウディーイウカ|"
        "アウディイウカ|阿夫迪夫卡|阿夫杰耶夫卡|Αβντιίβκα|अवदीव्का|আভদিভকা"
    ),
    "Severodonetsk": (
        "Sjewjerodonezk|Sieverodonetsk|"
        "Sievierodonetsk|Сєвєродонецьк|Сіверськодонецьк|Северодонецк|سيفيرودونيتسك|סברודונצק|"
        "세베로도네츠크|セベロドネツク|セヴェロドネツク|北顿涅茨克|Σεβεροντονέτσκ|"
        "सेवेरोदोनेत्स्क|সেভেরোদোনেৎস্ক"
    ),
    "Izium": (
        "Izioum|"
        "Izyum|Isjum|Ізюм|Изюм|إيزيوم|איזיום|이지움|イジューム|イジュム|伊久姆|伊兹尤姆|Ιζιούμ|"
        "इज़ियम|ইজিউম"
    ),
    "Tyre": ("Тир|صور|צור|티레|ティルス|ティール|提尔|推罗|Τύρος|टायर|টায়ার"),
    "Baalbek": (
        "Baalbeck|Баальбек|بعلبك|בעלבכ|바알베크|バールベック|巴勒贝克|巴勒貝克|Μπααλμπέκ|"
        "बालबेक|বালবেক"
    ),
    "Ashdod": (
        "Aschdod|"
        "Ашдод|أشدود|اشدود|אשדוד|아슈도드|アシュドッド|阿什杜德|阿什多德|Ασντόντ|अशदोद|আশদোদ"
    ),
    "Ashkelon": (
        "Aschkelon|Ascalon|"
        "Ashqelon|Ашкелон|عسقلان|אשקלון|아슈켈론|アシュケロン|阿什凯隆|阿什凱隆|Ασκελόν|"
        "अश्कलोन|আশকেলন"
    ),
    "Netanya": (
        "Нетания|Нетанія|نتانيا|נתניה|네타냐|ネタニヤ|ネタニア|内坦亚|內坦亞|Νετάνια|नेतन्या|নেতানিয়া"
    ),
    "Eilat": (
        "Elat|Эйлат|Ейлат|إيلات|ايلات|אילת|에일라트|エイラート|エイラト|埃拉特|Εϊλάτ|एइलात|ইলাত"
    ),
    "Sderot": ("Сдерот|سديروت|שדרות|스데로트|スデロット|斯德洛特|斯德罗特|Σντερότ|सदेरोत"),
    "Khan Yunis": (
        "Chan Yunis|Jan Yunis|Han Yunus|"
        "Khan Younis|Khan Younes|Хан-Юнис|Хан-Юніс|خان يونس|خان یونس|ח'אן יונס|חאן יונס|칸유니스|"
        "ハンユニス|ハーン・ユーニス|汗尤尼斯|Χαν Γιουνίς|खान यूनिस|খান ইউনিস"
    ),
    "Rafah": ("Refah|Rafach|Рафах|رفح|רפיח|라파|ラファ|ラファハ|拉法|Ράφα|राफ़ा|रफ़ा|রাফাহ|রাফা"),
    "Deir al-Balah": (
        "Deir el-Balah|Дейр-эль-Балах|Дейр-ель-Балах|دير البلح|דיר אל-בלח|데이르알발라|"
        "デイルバラハ|"
        "デイル・アル・バラフ|代尔拜莱赫|Ντέιρ αλ Μπαλάχ|दीर अल बलाह|দেইর আল-বালাহ"
    ),
    "Jabalia": (
        "Jabaliya|Jabalya|Джабалия|Джабалія|جباليا|ג'באליה|자발리아|ジャバリア|ジャバリヤ|"
        "贾巴利亚|Τζαμπάλια|"
        "जबालिया|জাবালিয়া"
    ),
    "Jenin": ("Dschenin|Дженин|Дженін|جنين|جنین|ג'נין|제닌|ジェニン|杰宁|傑寧|Τζενίν|जेनिन|জেনিন"),
    "Bethlehem": (
        "Betlehem|Belén|Betlemme|Bethléem|Вифлеем|Вифлеєм|بيت لحم|بیت لحم|בית לחם|베들레헴|"
        "ベツレヘム|伯利恒|伯利恆|Βηθλεέμ|बेथलहम|बेतलेहेम|বেথলেহেম"
    ),
    "Jericho": (
        "Jericó|Jéricho|Gerico|Ariha|Иерихон|Єрихон|أريحا|اريحا|اریحا|יריחו|예리코|여리고|"
        "エリコ|杰里科|"
        "耶利哥|Ιεριχώ|जेरिको|জেরিকো"
    ),
    "Tulkarm": (
        "Tulkarem|Тулькарм|Тулькарем|طولكرم|טולכרם|툴카렘|トゥールカリム|图勒凯尔姆|Τουλκάρεμ|"
        "तुलकरम|"
        "তুলকারম"
    ),
    "Ajman": ("Аджман|عجمان|עג'מאן|아지만|アジュマーン|阿治曼|Ατζμάν|अजमान|আজমান"),
    "Natanz": ("Натанз|نطنز|נתנז|나탄즈|ナタンズ|ナタンツ|纳坦兹|納坦茲|Νατάνζ|नतांज|নাতাঞ্জ"),
    "Bodrum": (
        "Бодрум|بودروم|בודרום|보드룸|ボドルム|博德鲁姆|博德魯姆|Αλικαρνασσός|Μπόντρουμ|बोडरम|বোদরুম"
    ),
    "Muzaffarabad": (
        "Музаффарабад|مظفر آباد|مظفرآباد|מוזפראבאד|무자파라바드|ムザファラバード|"
        "ムザッファラーバード|穆扎法拉巴德|"
        "Μουζαφαραμπάντ|मुज़फ़्फ़राबाद|मुजफ्फराबाद|মুজাফফরাবাদ"
    ),
    "Noida": ("Нойда|نويدا|نوئیڈا|נוידה|노이다|ノイダ|诺伊达|諾伊達|Νόιντα|नोएडा|নয়ডা"),
    "Ayodhya": (
        "Айодхья|أيوديا|ایودھیا|אייודהיה|아요디아|アヨーディヤー|アヨディヤ|阿约提亚|阿約提亞|"
        "Αγιόντια|अयोध्या|"
        "অযোধ্যা"
    ),
    "Kannur": ("Cannanore|Каннур|كانور|کنور|קאנור|칸누르|カンヌール|坎努尔|Κανούρ|कन्नूर|কন্নুর"),
    "Thrissur": (
        "Trichur|Триссур|Тричур|تريسور|تھریسور|תריסור|트리슈르|トリシュール|特里苏尔|特里丘尔|"
        "Τρισούρ|त्रिशूर|"
        "त्रिस्सूर|ত্রিশূর"
    ),
    "Cox's Bazar": (
        "Кокс-Базар|كوكس بازار|کاکس بازار|קוקס בזאר|콕스바자르|コックスバザール|科克斯巴扎尔|"
        "考克斯巴扎|Κοξ Μπαζάρ|"
        "कॉक्स बाज़ार|কক্সবাজার"
    ),
    "Saitama": ("Сайтама|سايتاما|سائیتاما|סאיטאמה|사이타마|さいたま|埼玉|Σαϊτάμα|साइतामा|সাইতামা"),
    "Pattaya": ("Паттайя|Патая|باتايا|پاتایا|פטאיה|파타야|パタヤ|芭提雅|芭達雅|Πατάγια|पटाया|পাতায়া"),
    "Kidal": ("Кидаль|Кідаль|كيدال|کیدال|קידאל|키달|キダル|基达尔|基達爾|Κιντάλ|किडाल|কিদাল"),
    "Soweto": (
        "Соуэто|Совето|سويتو|سوویٹو|סווטו|소웨토|ソウェト|索韦托|索維托|Σοβέτο|सोवेटो|সোয়েটো"
    ),
    "Anaheim": (
        "Анахайм|Анагайм|أنهايم|آناهایم|אנהיים|애너하임|アナハイム|阿纳海姆|安那翰|Άναχαϊμ|"
        "Αναχάιμ|अनाहाइम|"
        "অ্যানাহাইম"
    ),
    "Uvalde": (
        "Ювалде|Ювалді|يوفالدي|אוולדה|יובאלדי|유밸디|유발데|ユバルディ|尤瓦尔迪|尤瓦爾迪|"
        "Γιουβάλντε|उवाल्डे|"
        "উভালদে"
    ),
    "El Alto": (
        "Эль-Альто|Ель-Альто|إل ألتو|אל אלטו|엘알토|エル・アルト|エルアルト|埃尔阿尔托|Ελ Άλτο|"
        "एल आल्टो|এল আলতো"
    ),
    "Mansoura": (
        "Mansura|Эль-Мансура|Мансура|المنصورة|מנסורה|만수라|マンスーラ|曼苏拉|曼蘇拉|Μανσούρα|"
        "मंसूरा|"
        "মানসুরা"
    ),
}
# Cities that name areas on the globe beside Natural Earth's 1:50m list: large ones, and ones that
# the news often names. The order is the order of the index, so do not sort them.
MORE_CITIES = {
    "Germany": (
        "Cologne, Düsseldorf, Dortmund, Essen, Leipzig, Hanover, Nuremberg, Bremen, Bonn, "
        "Mannheim, Karlsruhe, Stuttgart"
    ),
    "Netherlands": "Rotterdam, Utrecht, Eindhoven, Groningen",
    "Belgium": "Antwerp, Ghent, Bruges, Liège",
    "France": "Grenoble, Toulon, Nice",
    "United Kingdom": (
        "Liverpool, Leeds, Sheffield, Bristol, Nottingham, Leicester, Southampton, Portsmouth, "
        "Plymouth, Aberdeen, Dundee, Oxford, Cambridge, Brighton"
    ),
    "Ireland": "Cork, Galway, Limerick",
    "Spain": "Málaga, Zaragoza, Murcia, Palma, Alicante, Granada",
    "Portugal": "Porto, Braga",
    "Italy": "Verona",
    "Poland": "Łódź, Wrocław, Poznań, Szczecin, Lublin, Katowice, Rzeszów, Białystok",
    "Czechia": "Brno, Ostrava",
    "Slovakia": "Košice",
    "Hungary": "Debrecen, Szeged",
    "Romania": "Cluj-Napoca, Timișoara",
    "Bulgaria": "Plovdiv, Varna, Burgas",
    "Greece": "Patras",
    "Serbia": "Niš",
    "Croatia": "Split",
    "Bosnia and Herzegovina": "Mostar",
    "Cyprus": "Limassol",
    "Ukraine": (
        "Luhansk, Mariupol, Kherson, Zaporizhzhia, Mykolaiv, Kryvyi Rih, Poltava, Sumy, "
        "Chernihiv, Cherkasy, Vinnytsia, Rivne, Lutsk, Ternopil, Ivano-Frankivsk, Uzhhorod, "
        "Khmelnytskyi, Kropyvnytskyi, Melitopol, Berdiansk, Bakhmut, Kramatorsk, Sloviansk, "
        "Pokrovsk, Avdiivka, Severodonetsk, Lysychansk, Kupiansk, Izium, Simferopol, Kerch, "
        "Yalta"
    ),
    "Russia": "Belgorod, Kursk, Makhachkala, Vladikavkaz, Tula",
    "Belarus": "Homel, Vitebsk, Grodno, Mogilev",
    "Estonia": "Tartu",
    "Lithuania": "Kaunas, Klaipėda",
    "Finland": "Turku",
    "Sweden": "Gothenburg, Uppsala",
    "Norway": "Stavanger",
    "Denmark": "Aarhus, Odense, Aalborg",
    "Switzerland": "Basel, Lausanne",
    "Austria": "Graz, Linz, Salzburg, Innsbruck",
    "Syria": "Homs, Hama, Latakia, Idlib, Raqqa, Deir ez-Zor, Daraa, Palmyra, Tartus",
    "Iraq": "Erbil, Karbala, Fallujah, Ramadi, Sulaymaniyah, Tikrit, Samarra",
    "Lebanon": "Sidon, Tyre, Baalbek, Nabatieh",
    "Israel": "Haifa, Beersheba, Ashdod, Ashkelon, Netanya, Eilat, Nazareth, Sderot",
    "Palestine": (
        "Khan Yunis, Rafah, Deir al-Balah, Jabalia, Jenin, Nablus, Hebron, Bethlehem, Jericho, "
        "Tulkarm"
    ),
    "Jordan": "Zarqa, Irbid, Aqaba",
    "Egypt": "Giza, Mansoura, Tanta, Ismailia",
    "Libya": "Sirte, Derna, Tobruk",
    "Tunisia": "Sfax",
    "Morocco": "Tangier, Agadir, Meknes",
    "Saudi Arabia": "Dammam, Taif, Yanbu",
    "United Arab Emirates": "Sharjah, Ajman",
    "Yemen": "Hodeidah, Marib, Mukalla",
    "Iran": "Qom, Abadan, Karaj, Kerman, Natanz, Bushehr, Rasht, Zahedan, Kermanshah, Urmia",
    "Turkey": (
        "Antalya, Bodrum, Gaziantep, Diyarbakir, Kayseri, Mersin, Trabzon, Şanlıurfa, Van, Antakya"
    ),
    "Afghanistan": "Jalalabad, Kunduz",
    "Pakistan": "Faisalabad, Rawalpindi, Sialkot, Muzaffarabad",
    "India": (
        "Noida, Gurugram, Ayodhya, Imphal, Shillong, Kohima, Dehradun, Shimla, Panaji, Udaipur, "
        "Gorakhpur, Kannur, Thrissur"
    ),
    "Bangladesh": "Sylhet, Cox's Bazar",
    "Sri Lanka": "Jaffna",
    "Nepal": "Pokhara",
    "Myanmar": "Myitkyina",
    "China": "Foshan, Haikou, Sanya, Tangshan, Zhuhai",
    "Taiwan": "Tainan, Hsinchu",
    "Japan": "Yokohama, Kobe, Kawasaki, Saitama, Fukushima",
    "South Korea": "Daegu, Ulsan, Suwon, Jeju",
    "Philippines": "Quezon City",
    "Indonesia": "Denpasar, Yogyakarta, Palu",
    "Vietnam": "Hue, Nha Trang",
    "Thailand": "Phuket, Pattaya, Hat Yai",
    "Malaysia": "Johor Bahru, Ipoh, Kota Kinabalu, Malacca",
    "Uzbekistan": "Namangan",
    "Kyrgyzstan": "Osh",
    "Tajikistan": "Khujand",
    "Armenia": "Gyumri",
    "Georgia": "Kutaisi",
    "Azerbaijan": "Ganja, Stepanakert",
    "Nigeria": "Jos, Onitsha, Zaria, Aba, Katsina, Bauchi, Calabar",
    "Ghana": "Kumasi, Tamale",
    "Mali": "Mopti, Kidal",
    "Congo (Kinshasa)": "Bukavu, Bunia, Beni",
    "Kenya": "Kisumu, Nakuru, Garissa, Lamu",
    "Uganda": "Entebbe",
    "Ethiopia": "Hawassa",
    "Somalia": "Bosaso, Kismayo",
    "Zambia": "Ndola",
    "South Africa": "Soweto, Polokwane",
    "Madagascar": "Toamasina",
    "United States of America": (
        "Columbus, Charlotte, Louisville, Newark, Oakland, Berkeley, Long Beach, Virginia Beach, "
        "Arlington, Wichita, Bakersfield, Anaheim, Fort Lauderdale, Lexington, Greensboro, "
        "Durham, Madison, Mobile, Little Rock, Providence, Hartford, Lubbock, Brownsville, "
        "McAllen, Uvalde, Chattanooga, Springfield, Toledo, Akron, Dayton, Flint, Grand Rapids, "
        "Ann Arbor, Trenton, Tuscaloosa, Riverside"
    ),
    "Canada": "Kelowna",
    "Mexico": "Ciudad Juárez, Reynosa, Querétaro, Toluca, Morelia, Tapachula",
    "Colombia": "Cúcuta, Bucaramanga",
    "Venezuela": "Barquisimeto, Maracay",
    "Ecuador": "Esmeraldas",
    "Peru": "Puno, Chiclayo",
    "Bolivia": "Cochabamba, El Alto, Potosí",
    "Argentina": "La Plata, Ushuaia",
    "Chile": "Temuco",
    "Paraguay": "Encarnación",
    "Brazil": "Santos, João Pessoa",
    "Haiti": "Cap-Haïtien",
    "Puerto Rico": "Ponce",
    "Honduras": "San Pedro Sula",
    "Jamaica": "Montego Bay",
    "Australia": "Geelong, Wollongong, Toowoomba",
    "New Zealand": "Tauranga",
}
# The same city goes by another name in Natural Earth. Springfield is the one in Illinois.
NAMED_THERE = {
    "Mansoura": "El Mansura",
    "Yanbu": "Yanbu al Bahr",
    "Hodeidah": "Al Hudaydah",
    "Palmyra": "Tadmur",
    "Hawassa": "Awasa",
    "Homel": "Homyel",
    "Taif": "Ta'if",
    "Springfield": 1159146271,
}

# From here on, the towns. Numbers are Natural Earth's own (NE_ID).
# Natural Earth gives these the English name and the translations of another place: Hail is "Saudi
# Arabia" and Bhuj is "Bhojpur". They keep their own name and lose the translations.
OTHER_PLACE = {
    1159119843: "Toumodi",
    1159120795: "Kampong Speu",
    1159122929: "Tacuarembó",
    1159129345: "Celaya",
    1159130209: "Hangu",
    1159131117: "Guaíra",
    1159131935: "Ingeniero Juárez",
    1159136069: "Rosario",
    1159136215: "Hail",
    1159136265: "Sotik",
    1159136995: "Quissico",
    1159138425: "Aldama",
    1159139001: "Al Marj",
    1159139161: "Pyongsan",
    1159139707: "Ningde",
    1159139827: "Kuta",
    1159140381: "Mansoura",
    1159141423: "Mbanza-Ngungu",
    1159142101: "Coquimbo",
    1159142649: "Amarah",
    1159142973: "Bhuj",
    1159143801: "Little Current",
    1159143991: "Bafang",
    1159144699: "Camabatela",
    1159145971: "Aunglan",
    1159146487: "Colón",
    1159146993: "Tianmen",
    1159148557: "Vallenar",
}
# The right place under a name that is misspelled, or that people do not use.
TIDIED = {
    1159126999: "Abadan",
    1159129545: "Osakarovka",
    1159130165: "Tengchong",
    1159130333: "Suileng",
    1159135991: "Nuevo Rocafuerte",
    1159137709: "Chistopol",
    1159138381: "Huatabampo",
    1159138417: "Tamazunchale",
    1159139175: "Kilju",
    1159140473: "Berenice",
    1159140711: "Qiemo",
    1159141751: "Tirupati",
    1159142911: "Tiruvannamalai",
    1159143223: "Barra do Corda",
    1159143387: "Barra do Garças",
    1159143395: "Barra do Bugres",
    1159145317: "Kwinana",
    1159145569: "Woomera",
    1159147137: "Manzhouli",
    1159147299: "Zhezkazgan",
    1159147969: "Gedaref",
    1159147987: "Kadugli",
    1159148409: "Tumaco",
    1159148633: "Harar",
}
# Natural Earth has these a second time: Kasserine, Adapazarı, Aktau and Bandar Lampung.
TWICE = {1159112827, 1159113425, 1159122651, 1159139819}
# Of two towns with one name, the one with more people comes first. The first five are villages that
# Natural Earth gives the population of a large namesake. The others are not the one people mean.
FEWER = {
    1159148899: 0,  # Vila Velha, Amapá
    1159148747: 0,  # Crato, Amazonas
    1159148743: 0,  # Natal, Amazonas
    1159137533: 0,  # Nakhodka, Yamal-Nenets
    1159146611: 0,  # Noginsk, Krasnoyarsk
    1159137943: 158000,  # Cadiz, Philippines
    1159133615: 150000,  # York, Pennsylvania
    1159138545: 162000,  # Salamanca, Mexico
    1159148471: 170000,  # Fuyang, Zhejiang
}
# Natural Earth is 10 to 40 km off here, and GDELT is right.
MOVED = {
    1159124457: (-97.108, 32.736),  # Arlington, Texas
    1159147013: (111.474, 27.244),  # Shaoyang
    1159114889: (25.8, 46.35),  # Miercurea Ciuc
    1159117825: (-78.133, 18.219),  # Savanna-la-Mar
    1159143823: (-91.917, 50.1),  # Sioux Lookout
    1159148677: (55.2, 45.317),  # Beyneu
    1159129785: (115.963, 39.481),  # Zhuozhou
    1159120605: (61.883, 30.967),  # Zaranj
    1159147523: (30.222, 51.273),  # Chernobyl
    1159141165: (131.154, 46.636),  # Shuangyashan
    1159147667: (-66.383, 50.2),  # Sept-Îles
    1159145327: (129.09, -24.87),  # Kaltukatjara
}
# The towns follow the rule of the cities above: GDELT's country, but Palestinian towns say
# Palestine. Where GDELT names no town of a territory, its other towns there decide.
TOWN_COUNTRIES = {
    ("Russia", "Crimea"): "Ukraine",
    ("Somaliland", None): "Somalia",
    ("Northern Cyprus", None): "Cyprus",
    ("Morocco", "Oued el Dahab"): "Western Sahara",
    ("Morocco", "LaRyoune - Boujdour - Sakia El Hamra"): "Western Sahara",
    ("France", "Guinaa"): "French Guiana",
    ("France", "Amapá"): "French Guiana",
    ("France", "Guadeloupe"): "Guadeloupe",
    ("France", "La Réunion"): "Réunion",
    ("France", "Moyotte"): "Mayotte",
    ("Necw Zealand", "Otago"): "New Zealand",
    ("Chatham Islands", "Chatham Is. aggregation"): "New Zealand",
    ("Kermadec Islands", "South I. remainder"): "New Zealand",
}
# Single towns that Natural Earth puts on the wrong side of a border, and Smara as above.
ACROSS = {
    1159148257: "Western Sahara",  # Smara
    1159144595: "Armenia",  # Kapan
    1159136625: "Zambia",  # Luangwa
    1159131943: "Paraguay",  # Doctor Pedro P. Peña
    1159139267: "Angola",  # Cuangar
    1159142173: "Cameroon",  # Moloundou
    1159135991: "Ecuador",  # Nuevo Rocafuerte
    1159116505: "Lesotho",  # Qacha's Nek
    1159119035: "Equatorial Guinea",  # Ebebiyín
    1159131899: "Bolivia",  # Yacuíba
    1159134855: "South Africa",  # Golela
    1159137085: "Kenya",  # Mandera
    1159148209: "Senegal",  # Saint-Louis
}
# Provinces that Natural Earth misspells, cuts short or writes at length, where the search shows
# them.
AREAS = {
    1159122569: "Oromia",  # Gore, Ethiopia
    1159134159: "Kherson",  # The file says Crimea.
    1159139387: None,  # Saint-Georges, French Guiana. The file says Amapá, which is in Brazil.
    "Ais": "Aysén",
    "Amapi": "Amapá",
    "BHo-B": "Bío-Bío",
    "Bol": "Bolívar",
    "Bretagne": "Brittany",
    "Ciudad de Buenos Aires": "Buenos Aires",
    "Comunidad Foral de Navarra": "Navarra",
    "Evenk": "Krasnoyarsk",
    "Goi": "Goiás",
    "Libertador General Bernardo O'Higgins": "O'Higgins",
    "Maga Buryatdan": "Magadan",
    "Magallanes y Antartica Chilena": "Magallanes",
    "Maranh": "Maranhão",
    "Moskovsskaya": "Moscow Oblast",
    "Nei Mongol": "Inner Mongolia",
    "Nicaragua": "Río San Juan",
    "Niedersachsen": "Lower Saxony",
    "Orange Free State": "Free State",
    "Primor'ye": "Primorye",
    "Región de Murcia": "Murcia",
    "Sakha (Yakutia)": "Sakha",
    "Xinjiang Uygur": "Xinjiang",
}
# Provinces that are damaged in Natural Earth itself: its ADM1NAME column has a wrong letter or a
# "?" where a letter with an accent was, or ends there. The right names are those of the unit that
# holds the town in its file of states and provinces. By country, because "Tak" is right in
# Thailand.
DAMAGED = {
    "Albania": {"Kor": "Korçë"},
    "Algeria": {"BZchar": "Béchar", "Ghardaaa": "Ghardaïa", "SZtif": "Sétif", "TZbessa": "Tébessa"},
    "Angola": {"BiO": "Bié", "HuOla": "Huíla", "UGge": "Uíge"},
    "Argentina": {
        "CRrdoba": "Córdoba",
        "Neuqutn": "Neuquén",
        "RRo Negro": "Río Negro",
        "Tucumtn": "Tucumán",
    },
    "Azerbaijan": {
        "?li Bayramli": "Shirvan",
        "G?d?b?y": "Gədəbəy",
        "G?nc?": "Ganja",
        "Q?b?l?": "Qəbələ",
        "S?ki": "Şəki",
    },
    "Brazil": {"Par": "Pará", "Rondinia": "Rondônia"},
    "Cambodia": {"Prey Ving": "Prey Veng", "StMng Tr": "Stung Treng", "Tak": "Takéo"},
    "Chile": {
        "La Araucanpa": "La Araucanía",
        "Los R": "Los Ríos",
        "Tarapac": "Tarapacá",
        "Tarapace": "Tarapacá",
        "Tarapacm": "Tarapacá",
    },
    "Colombia": {"Caqueti": "Caquetá"},
    "Congo (Kinshasa)": {"Cquateur": "Équateur", "Kasao-Occidental": "Kasaï-Occidental"},
    "Ecuador": {"Gal": "Galápagos"},
    "France": {"Guinaa": "French Guiana", "Moyotte": "Mayotte"},
    "Gabon": {"Moyen-Ogooul": "Moyen-Ogooué", "Ogoou": "Ogooué-Ivindo"},
    "Kazakhstan": {"Aqt": "Aqtöbe"},
    "Liberia": {"GrandGedeh": "Grand Gedeh", "GrandKru": "Grand Kru"},
    "Morocco": {
        "LaRyoune - Boujdour - Sakia El Hamra": "Laâyoune - Boujdour - Sakia El Hamra",
        "Mekncs - Tafilalet": "Meknès - Tafilalet",
    },
    "Mozambique": {"Nassa": "Niassa"},
    "New Zealand": {"Malborough": "Marlborough"},
    "Norway": {"MOre og Romsdal": "Møre og Romsdal", "Ãstfold": "Østfold"},
    "Paraguay": {
        "Alto Paran": "Alto Paraná",
        "Alto Paranp": "Alto Paraná",
        "Boqueran": "Boquerón",
        "Canindey": "Canindeyú",
        "Itapga": "Itapúa",
        "Peembucy": "Ñeembucú",
    },
    "Peru": {"HuRnuco": "Huánuco"},
    "South Sudan": {"Jungoli": "Jonglei", "Warap": "Warrap"},
    "Thailand": {"Songkhla (Songkhla Lake)": "Songkhla"},
    "Tunisia": {"Kasssrine": "Kassérine", "MUdenine": "Médenine"},
    "Venezuela": {"Anzoztegui": "Anzoátegui"},
    "Vietnam": {
        "B?c Giang": "Bắc Giang",
        "B?c Liêu": "Bạc Liêu",
        "B?n Tre": "Bến Tre",
        "BNnh Phu?c": "Bình Phước",
        "Bà R?a - Vung Tàu": "Bà Rịa - Vũng Tàu",
        "Bình Thu?n": "Bình Thuận",
        "Bình Ð?nh": "Bình Định",
        "Cao B?ng": "Cao Bằng",
        "H? Chí Minh city": "Hồ Chí Minh",
        "H?i Duong": "Hải Dương",
        "L?ng Son": "Lạng Sơn",
        "Lâm Ð?ng": "Lâm Đồng",
        "Nam n?nh": "Nam Định",
        "Ngh? An": "Nghệ An",
        "Ninh Bmnh": "Ninh Bình",
        "Ninh Thu?n": "Ninh Thuận",
        "Phú Th?": "Phú Thọ",
        "Qu?ng Bình": "Quảng Bình",
        "Qu?ng Nam": "Quảng Nam",
        "Qu?ng Ngãi": "Quảng Ngãi",
        "Qu?ng Ninh": "Quảng Ninh",
        "Qu?ng Tr?": "Quảng Trị",
        "Th?a Thiên - Hu?": "Thừa Thiên Huế",
        "ThMi Bmnh": "Thái Bình",
        "Thanh H": "Thanh Hóa",
        "TrM Vinh": "Trà Vinh",
        "Vi?n Bi": "Điện Biên",
        "d?ng b?ng sông C?u Long": "Mekong Delta",
        "Ðà N?ng": "Đà Nẵng",
        "Ð?ng Tháp": "Đồng Tháp",
        "Ðông B?c": "Đông Bắc",
        "Ðông Nam B?": "Đông Nam Bộ",
    },
}
# Town names that are everyday words too, or the name of a much better known state or borough. The
# search lists the town, but Enter searches the headlines. A word that is written with an accent
# stands here as it is written, and a second time without it.
WORDS = {
    *("alert", "alice", "alliance", "alpine", "alta", "americana", "amos", "anderson"),
    *("angers", "aurora", "azul", "barras", "bath", "batman", "bello", "bend", "bishop"),
    *("bo", "boulder", "brooks", "bryan", "butte", "buy", "calabozo", "caldera"),
    *("campaña", "como", "cómo", "elk", "florida", "manhattan", "paro"),
    *("campana", "canela", "canton", "cartwright", "circle", "clare", "cobalt", "colon"),
    *("concord", "constitucion", "cornwall", "coronel", "craig", "dalton", "dauphin"),
    *("derby", "dolores", "eagle", "emerald", "enterprise", "entre rios", "estancia"),
    *("everett", "flores", "forbes", "frontera", "galena", "gander", "gar", "gary"),
    *("gore", "gracias", "granja", "greenstone", "guarda", "guide", "hail", "harper"),
    *("hearst", "hickory", "ho", "homer", "homestead", "honda", "hot springs"),
    *("hudson bay", "hughes", "hun", "independence", "ironwood", "jasper", "jurado"),
    *("laguna", "lai", "lander", "laurel", "lawrence", "lead", "leo", "linden", "lira"),
    *("lobos", "lowell", "magdalena", "man", "manga", "mango", "mao", "marathon"),
    *("marion", "mascara", "merced", "meridian", "mesa", "midland", "milagro", "minas"),
    *("mitchell", "montana", "moss", "nan", "needles", "nelson", "nord", "norman", "ob"),
    *("ontario", "oral", "palmas", "palmer", "panda", "paraiso", "parana", "passos"),
    *("patos", "picos", "pilar", "pita", "po", "price", "progreso", "progress", "pueblo"),
    *("raton", "reading", "registro", "resistencia", "reyes", "rodeo", "ruse", "sale"),
    *("salmon", "salt", "salto", "same", "san", "sanford", "sari", "scone", "seymour"),
    *("shannon", "sherman", "smithers", "socorro", "soledad", "southern cross"),
    *("spencer", "springs", "superior", "sur", "tame", "tara", "teller", "tema"),
    *("temple", "terrace", "theodore", "tom price", "tombstone", "tours", "turbo"),
    *("tyler", "vera", "vernal", "vernon", "virginia", "vladimir", "wa", "wainwright"),
    *("wales", "wick", "wiseman", "woodward", "ye", "young"),
}


EXTRA = EVERYDAY | {name: row.split("|") for name, row in BY_HAND_SPELLINGS.items()}


def script_of(spelling):
    letter = next((c for c in spelling if c.isalpha()), None)
    return letter and SCRIPTS.get(unicodedata.name(letter, "").split(" ")[0])


def with_everyday(name, script, row):
    """One row of a script's file, with the everyday spellings of that city added."""
    known = row.split("|") if row else []
    extra = [s for s in EXTRA.get(name, []) if script_of(s) == script and s not in known]
    return "|".join(known + extra)


# Letters that Unicode does not take apart, as in places.ts. Casefold already turns ß into ss.
LETTERS = str.maketrans({"ł": "l", "ø": "o", "đ": "d", "ı": "i", "æ": "ae", "œ": "oe"})


def fold(text):
    """Without accents, apostrophes and case, as the site compares names (places.ts)."""
    text = unicodedata.normalize("NFKD", text).casefold()
    text = "".join(c for c in text if not unicodedata.combining(c) and c not in "'’‘ʼʻ`.")
    text = text.translate(LETTERS)
    return re.sub(r"[\s,()-]+", " ", text).strip()


def other_names(row, main, taken):
    """Other spellings of one city, by script. `taken` holds every city and country main name."""
    seen = {fold(main)}
    found = {}
    for key in OTHER_NAMES:
        for part in (row[key] or "").split("|"):
            # "Suzhou, Anhui" and "Ciudad de Guatemala (Guatemala City)" start with the name itself.
            # The site joins its lists with semicolons, and one Greek name ends in one.
            name = re.split(r"[,(;]", unicodedata.normalize("NFC", part))[0].strip()
            # "Seoul City" and "Nagoya City" are written with a suffix that people leave out.
            short = re.sub(r"(?<=..)(?:특별시|광역시|시|市|都)$", "", name)
            for spelling in (name, short):
                script = script_of(spelling)
                folded = fold(spelling)
                if not script or folded in seen or folded in taken or folded in ORDINARY:
                    continue
                if re.search(r"[0-9)/:]", spelling) or (script == "latin" and len(folded) < 4):
                    continue
                seen.add(folded)
                found.setdefault(script, []).append(spelling)
    return found


def is_city(row):
    """Whether Natural Earth's 1:50m list has the place. This rule gives exactly that list."""
    return row["SCALERANK"] <= 4 or row["FEATURECLA"] in {
        "Admin-0 capital",
        "Admin-0 capital alt",
        "Admin-0 region capital",
        "Admin-1 region capital",
        "Scientific station",
    }


def spot(row):
    """Where a town or an added city is. The point is often better than the two columns."""
    return MOVED.get(row["NE_ID"]) or tuple(round(value, 3) for value in row["point"])


def english_name(row):
    where = (round(row["LONGITUDE"], 3), round(row["LATITUDE"], 3))
    return OTHER_PLACE.get(row["NE_ID"]) or RENAMED.get(where) or row["NAME_EN"] or row["NAME"]


def town_name(row):
    """The town's own name: "Hafar Al-Batin", not "Hafar Al-Batin governorate"."""
    if row["NE_ID"] in TIDIED:
        return TIDIED[row["NE_ID"]]
    name = re.split(r"[,(/]", english_name(row))[0].strip().removesuffix(" governorate")
    short = re.sub(r" (?:County|Territory|Township|Town|City|District)$", "", name)
    return short if fold(short) in {fold(row["NAME"]), fold(row["NAMEASCII"] or "")} else name


def town_country(row):
    country = row["ADM0NAME"]
    return (
        ACROSS.get(row["NE_ID"])
        or (TOWN_COUNTRIES.get((country, row["ADM1NAME"])) or TOWN_COUNTRIES.get((country, None)))
        or country
    )


def people(row):
    return FEWER.get(row["NE_ID"], row["POP_MAX"])


catalogue = []
for feature in json.loads(source)["features"]:
    row = feature["properties"] | {"point": feature["geometry"]["coordinates"]}
    if row["NE_ID"] in OTHER_PLACE:
        row |= {key: None for key in OTHER_NAMES if key.startswith("NAME_")}
    catalogue.append(row)

places = []
for row in filter(is_city, catalogue):
    name = english_name(row)
    # Browsers know Kosovo as XK. Natural Earth has no code for it.
    country, code = COUNTRIES.get(
        (name, row["ADM0NAME"]),
        (row["ADM0NAME"], "XK" if row["ADM0NAME"] == "Kosovo" else row["ISO_A2"]),
    )
    places.append(
        (
            row["POP_MAX"],
            name,
            country,
            round(row["LONGITUDE"], 3),
            round(row["LATITUDE"], 3),
            ZONES.get((row["NAME_EN"], row["ADM0NAME"])) or row["TIMEZONE"] or "",
            row["ADM0CAP"],
            code,
            row,
        )
    )
counts = {(name, row["ADM1NAME"]): count for count, name, *_, row in places}
places = [
    (
        counts[SMALLER[key]] - 1 if (key := (name, rest[-1]["ADM1NAME"])) in SMALLER else count,
        name,
        *rest,
    )
    for count, name, *rest in places
]
# Population order gives ambiguous searches their most likely first match.
places.sort(key=lambda row: (-row[0], row[1], row[2]))


def zone_near(country, longitude, latitude):
    """The time zone of the closest Natural Earth city in the same country."""

    def distance(place):
        across = (place[3] - longitude) * math.cos(math.radians(latitude))
        return across**2 + (place[4] - latitude) ** 2

    closest = min((place for place in known if place[2] == country), key=distance)
    return closest[5], closest[7]


# The added cities follow in the order of their table, so no Natural Earth city moves.
known = tuple(places)
taken_names = {(place[1], place[2]) for place in known}
others = [row for row in catalogue if not is_city(row) and row["NE_ID"] not in TWICE]
# Of two towns with one name in one country, the larger is the city.
others.sort(key=lambda row: (-people(row), town_name(row), town_country(row), row["NE_ID"]))
by_name = {}
for row in others:
    for name in (row["NAME"], row["NAMEASCII"], town_name(row), str(row["NE_ID"])):
        by_name.setdefault((fold(name or ""), town_country(row)), row)
nowhere = dict.fromkeys([*OTHER_NAMES, "ADM1NAME", "NE_ID"])
for country, names in MORE_CITIES.items():
    for name in names.split(", "):
        if (name, country) in taken_names:
            raise SystemExit(f"{name} is already in Natural Earth's list")
        row = by_name.get((fold(str(NAMED_THERE.get(name, name))), country), nowhere)
        place = FROM_GDELT.get(name) or BY_HAND.get(name)
        if (row is nowhere) != bool(place):
            raise SystemExit(f"{name}, {country} needs exactly one source")
        longitude, latitude = place or spot(row)
        zone, code = zone_near(country, longitude, latitude)
        places.append((0, name, country, longitude, latitude, zone, 0, code, row))
output = Path(__file__).resolve().parents[1] / "src/globe/place-index.json"
# Cities often share both their country and time zone. Store each pair once.
regions = {}
columns = {"name": [], "region": [], "longitude": [], "latitude": [], "capital": []}
codes = {}
for _, name, country, longitude, latitude, zone, capital, code, _ in places:
    region = regions.setdefault((country, zone), len(regions))
    codes.setdefault(country, code)
    columns["name"].append(name)
    columns["region"].append(region)
    columns["longitude"].append(round(longitude * 1000))
    columns["latitude"].append(round(latitude * 1000))
    columns["capital"].append(capital)

# Keep like values together for compression. Coordinates in this pinned catalogue
# already have three decimal places, so integer thousandths preserve every value.
# Each region's first city supplies a whole-degree origin for the remaining coordinates.
# Short local offsets compress better and retain the exact integer thousandths.
for axis in ("longitude", "latitude"):
    origins = {}
    for i, (region, value) in enumerate(zip(columns["region"], columns[axis], strict=True)):
        if region in origins:
            columns[axis][i] = value - origins[region]
        else:
            origins[region] = (value // 1000) * 1000
# Two cities of one country can share a name. Only those carry their province.
named = Counter((name, country) for _, name, country, *_ in places)
areas = {
    str(i): row["ADM1NAME"]
    for i, (_, name, country, *_, row) in enumerate(places)
    if named[name, country] > 1 and row["ADM1NAME"]
}
index = {"areas": areas, "countries": codes, "regions": list(regions), **columns}
output.write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n")

folder = Path(__file__).resolve().parents[1] / "public/place-names"
folder.mkdir(exist_ok=True)


def write(name, value):
    """One entry on a line, so that a change shows as the lines it touches."""
    text = json.dumps(value, ensure_ascii=False, separators=(",\n", ":"))
    (folder / f"{name}.json").write_text(text + "\n")


def write_spellings(prefix, names, spellings):
    """One row for each place, in the order of its list. A row may be empty."""
    for script in sorted(set(SCRIPTS.values())):
        write(
            prefix + script,
            [
                with_everyday(name, script, "|".join(found.get(script, [])))
                for name, found in zip(names, spellings, strict=True)
            ],
        )


# The towns, largest first. Added cities are no longer among them.
cities = {row["NE_ID"] for *_, row in places}
towns = [row for row in others if row["NE_ID"] not in cities]
town_names = [town_name(row) for row in towns]
city_folds = {fold(name) for name in columns["name"]}
country_folds = {fold(country) for country in codes}
taken = city_folds | country_folds
write_spellings(
    "",
    columns["name"],
    [other_names(row, name, taken | OWN_TOWNS) for _, name, *_, row in places],
)
# "Santiago" is no other spelling of a town: whoever types it means the city.
taken |= {fold(name) for name in town_names}
write_spellings(
    "towns-",
    town_names,
    [other_names(row, name, taken) for name, row in zip(town_names, towns, strict=True)],
)


def numbered(values):
    """Each different value once, and for every row its number. -1 stands for none."""
    numbers = {value: i for i, value in enumerate(sorted({value for value in values if value}))}
    return list(numbers), [numbers.get(value, -1) for value in values]


def province(row):
    if row["NE_ID"] in AREAS or row["NE_ID"] in ACROSS:
        # The file's own province of a town that it puts in the wrong country is wrong as well.
        return AREAS.get(row["NE_ID"])
    name = DAMAGED.get(row.get("ADM0NAME"), {}).get(row["ADM1NAME"], row["ADM1NAME"])
    return AREAS.get(name, name)


countries, country_of = numbered([town_country(row) for row in towns])
provinces, province_of = numbered([province(row) for *_, row in places] + [*map(province, towns)])
unused = {fold(word) for word in WORDS} - {fold(name) for name in town_names}
if unused:
    raise SystemExit(f"no town has the name {sorted(unused)}")
write(
    "towns",
    {
        "countries": countries,
        "areas": provinces,
        "words": sorted(WORDS),
        "cityAreas": province_of[: len(places)],
        "name": town_names,
        "country": country_of,
        "area": province_of[len(places) :],
        "longitude": [round(spot(row)[0] * 1000) for row in towns],
        "latitude": [round(spot(row)[1] * 1000) for row in towns],
    },
)
