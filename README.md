# ⚡ Xeli Turbo

Un script pour Chrome (via l'extension Tampermonkey). Il a deux rôles :

1. **Sur XELIBANK** : dès la fin des 60 secondes, il demande la carte directement au serveur, sans attendre l'animation de la carte qui se retourne. Il récupère le numéro, la date, le CVV et le nom, puis les envoie à tes onglets de paiement.
2. **Sur chaque onglet de paiement armé** : il remplit le numéro, la date (menus déroulants compris), le CVV et le nom, même quand ces champs sont dans des iframes de prestataires de paiement. Puis il **clique sur Payer**. Tous les onglets partent en même temps.

Tout est enregistré dans un **journal détaillé**, à la milliseconde près. Le numéro et le CVV n'y apparaissent jamais en clair.

> Toi, tu fais deux choses : passer la vérification « humain » du site et cliquer sur **Recevoir**. Le script fait le reste.

---

## 1. Installation (une seule fois, 5 minutes)

1. Dans Chrome, installe **Tampermonkey** depuis le Chrome Web Store.
2. Va sur `chrome://extensions`, ouvre **Détails** de Tampermonkey et active **« Autoriser les scripts utilisateur »**. Si cette option n'existe pas, active le **Mode développeur** (interrupteur en haut à droite).
3. Ouvre le fichier `xeli-turbo.user.js` sur GitHub et clique sur **Raw**. Sélectionne tout (⌘A) et copie (⌘C).
4. Clique sur l'icône Tampermonkey, puis **Créer un nouveau script**. Efface tout, colle (⌘V) et enregistre (⌘S).
5. Va sur https://xelibank.com : un panneau noir **⚡ Xeli Turbo** apparaît en haut à droite. C'est installé.

Pour une mise à jour, recommence les étapes 3 et 4 en remplaçant le contenu du script.

---

## 2. Répétition générale (à faire AVANT 18h, ça ne paie rien)

1. Pour chaque marchand, ouvre **une fenêtre Chrome séparée** (⌘N). Mets un article dans le panier et va **jusqu'à la page où l'on tape la carte**, avec l'adresse, la livraison et les CGV déjà cochées.
2. Dans cette fenêtre, le panneau **⚡ Xeli Turbo** apparaît en bas à droite. S'il n'apparaît pas : icône Tampermonkey → *Xeli Turbo : afficher le panneau ici*.
   - Clique sur **TEST**.
   - Regarde la ligne « Champs carte » : il faut N° ✅, Date ✅ et CVV ✅.
   - Regarde la ligne « Bouton Payer ». Si elle est vide ou fausse, clique sur **🎯 Désigner Payer**, puis sur le vrai bouton Payer du site. Le clic est bloqué, rien n'est payé.
3. Sur l'onglet XELIBANK, clique sur **🧪 Répétition**. Une **fausse** carte (4111…) est envoyée. Chaque onglet la remplit et entoure en rouge le bouton sur lequel il aurait cliqué. Il ne clique jamais avec la fausse carte, même en mode RÉEL.
4. Clique sur **📥 Journal** et envoie-moi le fichier `.txt` téléchargé. Je corrigerai ce qui ne marche pas pour ce marchand.

Si un site affiche « carte invalide » après la répétition, recharge simplement la page.

---

## 3. Le jour J (chaque jour)

| Heure | Action |
|---|---|
| 17:40 | Branche le chargeur. Ferme les autres applis et les onglets inutiles (le MacBook n'a que 8 Go). Si possible, connecte-toi en filaire ou reste près de la box. |
| 17:42 | Ouvre le Terminal et tape `caffeinate -d`, puis laisse-le ouvert : le Mac ne se mettra pas en veille. |
| 17:45 | Ouvre chaque marchand **dans sa propre fenêtre**, à l'étape « carte bancaire ». Ces pages expirent souvent après 15 à 20 minutes : ne les prépare pas trop tôt. Mets chaque onglet sur **RÉEL** (bouton rouge). |
| 17:48 | **Dispose les fenêtres en mosaïque**, toutes visibles à l'écran, même petites. Chrome ralentit les onglets cachés ; une fenêtre visible réagit tout de suite. |
| 17:50 | Ouvre https://xelibank.com et passe la vérification. Vérifie dans le panneau : « Onglets armés : N en RÉEL ». **Laisse XELIBANK au premier plan.** |
| 18:00 | Clique sur **RECEVOIR**. Le panneau doit afficher « ✅ Tu as voté RECEVOIR ». Tant que ce n'est pas le cas, il clignote en rouge. |
| 18:01 | Tu n'as rien à faire : la carte arrive, les onglets remplissent et paient. |
| Ensuite | Si un onglet n'a pas pu payer, va dessus : la carte y est déjà remplie, clique toi-même sur Payer. Le panneau XELIBANK affiche aussi la carte avec des boutons **Copier**. |
| Le soir | **📥 Journal** → envoie-moi le fichier. Je regarde ce qui a passé ou bloqué, et on ajuste pour le lendemain. |

**Stratégie paniers :** vise des paniers d'environ 30 à 80 €. Les gros montants semblent être refusés, sans doute à cause du 3-D Secure. Le script ne vérifie jamais le solde : tous les onglets en RÉEL tentent leur paiement.

---

## 4. Ce que le journal contient

- **XELIBANK** : chaque changement d'état du tour (vote, fin du vote, carte disponible), le décalage d'horloge avec le serveur, chaque tentative auprès du serveur (code de réponse, durée), le moment exact de réception de la carte (en ms après la fin du vote) et les transactions affichées par le site (pour savoir quels marchands passent).
- **Chaque marchand** : le délai de réception de la carte, chaque champ rempli (méthode, résultat, description du champ), le moment du clic sur Payer, les réponses réseau du paiement (refus, erreurs, 3-D Secure), les messages affichés à l'écran et la page de confirmation ou de refus.

Les numéros de carte n'y apparaissent qu'avec leurs 4 derniers chiffres. Les CVV et les e-mails sont masqués. Le journal peut contenir des extraits de réponses des marchands (par exemple un nom ou une adresse) : il reste sur ton Mac tant que tu ne l'envoies pas.

---

## 5. Réglages

En haut du script, dans `CFG` :

- `revealProbe` : demande la carte dès la fin du vote, sans attendre le signal du serveur (activé). Si le journal montre des refus `429` (trop de requêtes), passe-le à `false`.
- `payMaxWaitMs` : temps d'attente maximum pour que tous les champs soient remplis avant de cliquer (1 500 ms).
- `paySettleMs` : pause entre le remplissage et le clic (80 ms). Si un site refuse un clic trop rapide, monte à 200.

---

## 6. Limites connues

- Je n'ai pas encore vu de vraie réponse du serveur au moment de la carte : seul le code du site me dit à quoi elle ressemble. Le premier journal réel le confirmera.
- Les menus déroulants « faits maison » (qui ne sont pas de vrais `<select>`) ne sont pas gérés pour l'instant. La répétition le montrera.
- Certains prestataires de paiement peuvent refuser le remplissage automatique. Là aussi, la répétition le montrera.
- Un marchand peut annuler une commande après coup s'il la juge suspecte.

## Test automatique

`node tests/e2e.mjs` lance une fausse XELIBANK et 3 faux marchands dans Chromium : menus déroulants, champs dans des iframes d'un autre domaine, date avec masque de saisie, bouton désactivé, mode TEST. Le test vérifie les paiements et le masquage du journal.
