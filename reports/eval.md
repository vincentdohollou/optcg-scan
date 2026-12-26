# Évaluation de la reconnaissance

Généré le 2026-12-01.

### Évaluation de la reconnaissance (DINOv2 small (int8), clé af63352425)
- 900 photos simulées de 300 cartes, index de 7306 cartes
- **Bonne version exacte en 1er : 75.8 %**, bon numéro en 1er : 96.3 %, bonne version dans les 5 premières : 96.2 %
- Temps moyen d'inférence (CPU du runner) : 62 ms
- Scores bonne carte : p5 0.806, médiane 0.888 ; sans carte : médiane 0.366, p99 0.433, max 0.439
- Seuils suggérés : {"show":0.545,"lock":0.622,"high":0.852,"margin":0.016}

| seuil | photos au-dessus | bon numéro | bonne version | fonds au-dessus |
|---|---|---|---|---|
| 0.50 | 100.0 % | 96.3 % | 75.8 % | 0.0 % |
| 0.55 | 100.0 % | 96.3 % | 75.8 % | 0.0 % |
| 0.60 | 100.0 % | 96.3 % | 75.8 % | 0.0 % |
| 0.65 | 100.0 % | 96.3 % | 75.8 % | 0.0 % |
| 0.70 | 100.0 % | 96.3 % | 75.8 % | 0.0 % |
| 0.75 | 99.7 % | 96.5 % | 75.9 % | 0.0 % |
| 0.80 | 96.0 % | 97.5 % | 76.7 % | 0.0 % |
| 0.85 | 79.2 % | 99.6 % | 80.2 % | 0.0 % |
| 0.90 | 36.3 % | 100.0 % | 84.7 % | 0.0 % |

| carte attendue | carte trouvée | score | type d'erreur |
|---|---|---|---|
| OP05-018 Emporio Energy Hormone  | OP05-018 Emporio Energy Hormone  | 0.898 | même numéro |
| PRB02-014 Sabo SP | OP12-040 Kuzan  | 0.838 | autre carte |
| ST02-008 Scratchmen Apoo (Offline Regional 2024) [Finalist]  | ST02-008 Scratchmen Apoo (Online Regional 2024) [Finalist]  | 0.874 | même numéro |
| ST02-008 Scratchmen Apoo (Offline Regional 2024) [Finalist]  | ST02-008 Scratchmen Apoo (Offline Regional 2024) [Participant]  | 0.942 | même numéro |
| ST02-008 Scratchmen Apoo (Offline Regional 2024) [Finalist]  | ST02-008 Scratchmen Apoo (Offline Regional 2024) [Participant]  | 0.886 | même numéro |
| DON DON!! Card Uta · Gold | DON DON!! Card Uta | 0.876 | même numéro |
| DON DON!! Card Uta · Gold | DON DON!! Card Uta | 0.901 | même numéro |
| OP02-035 Trafalgar Law (Offline Regional 2023) [Finalist]  | OP02-035 Trafalgar Law (Online Regional 2023) [Participant]  | 0.903 | même numéro |
| P-091 Shirahoshi CS 26-27 Event Pack | P-091 Shirahoshi CS 26-27 Event Pack Finalist Ver. | 0.929 | même numéro |
| OP08-119 Kaido & Linlin Parallel | EB02-052 Enel Alternate Art | 0.826 | autre carte |
| OP06-068 Vinsmoke Reiju Full Art | OP06-068 Vinsmoke Reiju Jolly Roger Foil | 0.871 | même numéro |
| OP06-068 Vinsmoke Reiju Full Art | OP06-068 Vinsmoke Reiju Jolly Roger Foil | 0.896 | même numéro |
| OP17-021 Crone Oli  | OP17-021 Crone Oli  | 0.854 | même numéro |
| OP17-021 Crone Oli  | OP17-021 Crone Oli  | 0.848 | même numéro |
| OP17-021 Crone Oli  | OP17-021 Crone Oli  | 0.857 | même numéro |
| DON Special DON!! Card Pack DP-11  | DON Special DON!! Card Pack DP-02  | 0.890 | même numéro |
| OP10-113 Roronoa Zoro  | OP10-113 Roronoa Zoro Judge Pack Vol. 6 | 0.885 | même numéro |
| OP10-113 Roronoa Zoro  | OP10-113 Roronoa Zoro Judge Pack Vol. 6 | 0.835 | même numéro |
| OP05-073 Miss Doublefinger Zala · Full Art | OP05-073 Miss Doublefinger Zala · Judge Pack Vol. 3 | 0.856 | même numéro |
| OP05-073 Miss Doublefinger Zala · Full Art | OP05-073 Miss Doublefinger Zala | 0.881 | même numéro |
| P-088 Trafalgar Law CS 26-27 Event Pack | P-088 Trafalgar Law  | 0.860 | même numéro |
| P-088 Trafalgar Law CS 26-27 Event Pack | P-088 Trafalgar Law  | 0.840 | même numéro |
| P-088 Trafalgar Law CS 26-27 Event Pack | P-088 Trafalgar Law  | 0.856 | même numéro |
| OP06-110 Nekomamushi (Offline Regional 2024 Vol. 3) [Finalist]  | OP06-110 Nekomamushi (Online Regional 2024 Vol. 3) [Winner]  | 0.842 | même numéro |
| OP06-110 Nekomamushi (Offline Regional 2024 Vol. 3) [Finalist]  | OP06-110 Nekomamushi (Offline Regional 2024 Vol. 3) [Winner]  | 0.903 | même numéro |
