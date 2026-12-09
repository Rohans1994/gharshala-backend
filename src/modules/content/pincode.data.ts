/**
 * Curated Mumbai & MMR PIN codes with rich neighbourhood granularity.
 * Merged with live India Post results and used as an offline fallback by `pincode.service.ts`.
 */
export interface CuratedPincodeEntry {
  city: string;
  state: string;
  neighbourhoods: string[];
}

export const MUMBAI_PINCODE_DIRECTORY: Readonly<Record<string, CuratedPincodeEntry>> = {
  '400001': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Fort', 'Kala Ghoda', 'Ballard Estate', 'Churchgate', 'Nariman Point'],
  },
  '400005': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Colaba', 'Cuffe Parade', 'Navy Nagar', 'Apollo Bunder'],
  },
  '400007': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Grant Road', 'Tardeo', 'Nana Chowk', 'Gowalia Tank', 'Kemps Corner'],
  },
  '400012': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Lalbaug', 'Parel', 'Sewri', 'Parel Bhoiwada'],
  },
  '400013': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Lower Parel', 'Delisle Road', 'Worli Naka'],
  },
  '400014': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Dadar East', 'Hindu Colony', 'Parsi Colony', 'Naigaon'],
  },
  '400016': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Mahim', 'Mahim West', 'Shitladevi', 'Mori Road'],
  },
  '400018': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Worli', 'Worli Sea Face', 'Prabhadevi'],
  },
  '400019': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Matunga', 'King’s Circle', 'Sion West', 'Five Gardens'],
  },
  '400025': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Prabhadevi', 'New Prabhadevi', 'Siddhivinayak', 'Century Bazaar'],
  },
  '400026': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Cumballa Hill', 'Altamount Road', 'Pedder Road', 'Breach Candy'],
  },
  '400028': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Dadar West', 'Shivaji Park', 'Ranade Road', 'Portuguese Church'],
  },
  '400049': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Juhu', 'Juhu Tara Road', 'JVPD Scheme', 'Vile Parle West (Juhu)'],
  },
  '400050': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Bandra West', 'Pali Hill', 'Carter Road', 'Mount Mary', 'Hill Road'],
  },
  '400051': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Bandra East', 'Bandra Kurla Complex (BKC)', 'Kherwadi', 'Government Colony'],
  },
  '400052': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Khar West', 'Linking Road Khar', 'Pali Naka', 'Danda'],
  },
  '400053': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: [
      'Andheri West',
      'Lokhandwala Complex',
      'Oshiwara',
      'Four Bungalows',
      'Seven Bungalows',
      'Versova',
      'Azad Nagar',
      'DN Nagar',
    ],
  },
  '400054': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Santacruz West', 'Juhu Road', 'Linking Road Santacruz', 'Willingdon'],
  },
  '400055': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Santacruz East', 'Vakola', 'Kalina', 'Prabhat Colony'],
  },
  '400056': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Vile Parle West', 'Irla', 'Mithibai College Area', 'SV Road Parle'],
  },
  '400057': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Vile Parle East', 'Hanuman Road', 'Subhash Road', 'Parle Tilak'],
  },
  '400058': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Andheri West (SV Road)', 'Bhavan’s Campus', 'Gilbert Hill', 'Amboli'],
  },
  '400059': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Andheri East (Marol)', 'JB Nagar', 'Chakala MIDC', 'Saki Naka'],
  },
  '400061': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Versova', 'Yari Road', 'Madh Island', 'Aram Nagar'],
  },
  '400062': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Goregaon West', 'Jawahar Nagar', 'Bangur Nagar', 'Piramal Nagar'],
  },
  '400063': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Goregaon East', 'Aarey Road', 'Gokuldham', 'Oberoi Garden City', 'Dindoshi'],
  },
  '400064': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Malad West', 'Mindspace', 'Orlem', 'Evershine Nagar', 'Marve Road'],
  },
  '400067': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Kandivali West', 'Mahavir Nagar', 'Charkop', 'Poisar'],
  },
  '400071': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Chembur', 'Diamond Garden', 'Sindhi Society', 'Tilak Nagar'],
  },
  '400076': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Powai', 'Hiranandani Gardens', 'IIT Bombay Area', 'Chandivali'],
  },
  '400077': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Ghatkopar East', 'Pant Nagar', 'Garodia Nagar', 'Rajawadi'],
  },
  '400080': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Mulund West', 'Panch Rasta', 'Saraswat Colony', 'Yogi Hills'],
  },
  '400086': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Ghatkopar West', 'LBS Marg Ghatkopar', 'Sarvodaya Hospital Area', 'Asalpha'],
  },
  '400091': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Borivali West', 'IC Colony', 'Shimpoli', 'Gorai'],
  },
  '400092': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Borivali West (Central)', 'Chandavarkar Road', 'Vazira Naka', 'Kora Kendra'],
  },
  '400093': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Andheri East (Chakala)', 'Mahakali Caves Road', 'MIDC', 'Seepz'],
  },
  '400101': {
    city: 'Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Kandivali East', 'Thakur Village', 'Thakur Complex', 'Lokhandwala Township'],
  },
  '400601': {
    city: 'Thane',
    state: 'Maharashtra',
    neighbourhoods: ['Thane West', 'Gokhale Road', 'Majiwada', 'Naupada'],
  },
  '400607': {
    city: 'Thane',
    state: 'Maharashtra',
    neighbourhoods: ['Ghodbunder Road', 'Hiranandani Estate Thane', 'Brahmand', 'Patlipada'],
  },
  '400703': {
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Vashi', 'Sector 17 Vashi', 'Sanpada'],
  },
  '400706': {
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    neighbourhoods: ['Nerul', 'Seawoods', 'Darave', 'CBD Belapur'],
  },
};
