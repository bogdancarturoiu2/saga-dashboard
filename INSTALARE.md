# Instalare pe calculatorul mamei

Ghid pentru a pune Saga Dashboard pe calculatorul unde rulează Saga C.
Varianta automată durează cam 10–15 minute și nu cere terminal.

## Ce trebuie să știi înainte

- **Aplicația rulează pe același calculator cu Saga.** Citește backup-urile Saga din `C:\SAGA C.3.0\salv_bd`
  și Firebird-ul instalat de Saga (`C:\Program Files\Firebird\Firebird30_Saga`).
- **Nu scrie nimic în Saga.** Lucrează doar pe copii, în folderul aplicației (`C:\saga-dashboard\data-private`).
- **Se deschide doar de pe calculatorul acela** (`http://localhost:3000`). Nu e accesibilă din rețea sau din internet,
  deci nu trebuie schimbat nimic la firewall.
- **Codul e public pe GitHub, datele nu.** Datele contabile rămân doar pe calculatorul mamei; nu pleacă nicăieri.

## 1. Instalare automată (recomandat)

1. **În Saga, fă un backup** pentru firmele pe care vrei să le vezi: primul import citește ultimul backup al fiecărei firme.
2. Pe pagina proiectului de pe GitHub, la **Releases**, descarcă fișierul **`Instaleaza Saga Dashboard.cmd`**.
3. Dublu-click pe el. Windows poate avertiza, pentru că fișierul vine de pe internet:
   - **„Windows protected your PC”** (SmartScreen): apasă **More info** → **Run anyway**.
   - **„Doriți să permiteți acestei aplicații să facă modificări?”** (la instalarea Node.js și Python): apasă **Da**.
4. Dacă Saga sau Firebird nu sunt în folderele obișnuite, se deschide o fereastră în care alegi folderul.
   Pentru Firebird, alege folderul în care se află `gfix.exe`.
5. Așteaptă până scrie **„Gata”**, apoi apasă Enter.

Ce face installer-ul, în ordine:

| Pas | Ce face |
|---|---|
| Programe | Instalează **Node.js** și **Python** cu `winget` (instalatorul de programe din Windows), doar dacă lipsesc. |
| Cod | Descarcă ultima versiune a aplicației de pe GitHub în `C:\saga-dashboard`. |
| Pachete | Instalează ce folosește aplicația (Express, driverul Firebird), doar în folderul ei. |
| Import | Face primul import din backup-urile Saga. |
| Pornire | Programează aplicația să pornească singură, ascunsă, la fiecare deschidere a calculatorului. |
| Import de noapte | Programează importul zilnic la 02:00 (dacă PC-ul e închis atunci, rulează la următoarea pornire). |
| Iconiță | Pune **Saga Dashboard** pe Desktop. |

După instalare, aplicația se deschide din iconița **Saga Dashboard** de pe Desktop.
Nu mai e nicio fereastră neagră: serverul rulează în fundal.

## 2. Actualizări

Sunt **automate**: la fiecare deschidere a calculatorului, aplicația verifică pe GitHub dacă e o versiune nouă
și o instalează înainte să pornească. Datele (`data-private`) rămân neatinse.

Pentru o actualizare imediată, rulează din nou `Instaleaza Saga Dashboard.cmd`: păstrează datele și setările.

## 3. Opțional: capturile din Ghid

Ghidul din aplicație are loc pentru capturi de ecran cu firmele ei. Se fac o dată, după primul import
(folosește Microsoft Edge, care e deja în Windows). În PowerShell:

```powershell
cd C:\saga-dashboard
npm run guide:shots
```

## Ce să testeze mama

1. **Dashboard**: apar toate firmele? „Date până la” se potrivește cu ce știe ea?
2. **Ghid de utilizare** (în meniu): explică fiecare pagină și cum sunt calculate cifrele.
3. **Balanța** unei firme pe o lună închisă, comparată cu balanța din Saga, pe aceeași lună.
4. **Închiderea lunii** pe ultima lună: semnalează lucruri reale sau alarme false?
5. **Declarații** și **Noutăți**: termenele (inclusiv 21 decembrie) sunt corecte?

Orice cifră care nu se potrivește cu Saga: notează firma, pagina, luna și cele două valori.
Le punem ca teste, iar aplicația nu mai are voie să greșească acolo.

## Dacă ceva nu merge

| Ce vezi | Ce înseamnă | Ce faci |
|---|---|---|
| Installer-ul scrie **EROARE** cu roșu | Un pas n-a reușit (de obicei internetul sau un program refuzat la „Permiteți modificări?”). | Fă o poză ferestrei. Rulează din nou installer-ul: reia de unde a rămas. |
| `winget` nu e recunoscut | Windows mai vechi, fără App Installer. | Instalează „App Installer” din Microsoft Store, sau urmează instalarea manuală de mai jos. |
| `No Saga backups found in ...\salv_bd\0001` | Firma nu are backup. | Fă backup din Saga pentru firma aceea. |
| Eroare despre `fbclient.dll` sau `gfix.exe` | Firebird-ul Saga e în alt folder. | Rulează din nou installer-ul și alege folderul cu `gfix.exe`. |
| Pagina Facturi spune „Nu găsesc folderul în care Saga salvează facturile” | Saga ține facturile din SPV în afara folderului Saga, sau în altă structură decât `<firmă>\<lună>\FacturiPrimite`. | Găsește folderul cu facturile (`.xml`), apoi în PowerShell: `setx EFACTURA_DIR "D:\cale\catre\folder"`, repornește calculatorul și apasă „Actualizează din Saga”. |
| Iconița nu deschide nimic | Serverul nu a pornit. | Uită-te în `C:\saga-dashboard\data-private\server-errors.log`. |
| `Could not start on port 3000` | Alt program ocupă portul. | `setx PORT 3001`, repornește calculatorul și deschide `http://localhost:3001`. |
| Pagina spune „no data yet” | Nu s-a făcut încă importul. | Butonul „Actualizează din Saga” de pe Dashboard. |
| Verificarea ANAF sau PDF-urile facturilor nu merg | Ele au nevoie de internet. | Verifică internetul; restul aplicației merge și fără. |

## Dezinstalare

1. Start → **Task Scheduler** → șterge sarcinile **Saga Dashboard start** și **Saga Dashboard import**.
2. Șterge iconița de pe Desktop și folderul `C:\saga-dashboard` (cu el pleacă și copiile datelor).
   Saga nu e afectată.

---

## Anexă: instalare manuală (dacă varianta automată nu merge)

### Programe

| Program | De unde | Atenție la instalare |
|---|---|---|
| **Node.js**, versiunea LTS (minim 22.13) | https://nodejs.org | Lasă bifele implicite. |
| **Python**, ultima versiune 3.x | https://www.python.org/downloads/ | Bifează **„Add python.exe to PATH”** pe primul ecran. |

După instalare, închide și redeschide PowerShell. `node -v` și `py --version` trebuie să răspundă.

### Codul

Descarcă de pe GitHub: **Code** → **Download ZIP**, și dezarhivează în `C:\saga-dashboard`
(nu în `Documents` sau OneDrive: OneDrive ar sincroniza datele contabile).
Trebuie să vezi direct `package.json`, `server.js` etc. în `C:\saga-dashboard`.

### Pachete și primul import

```powershell
cd C:\saga-dashboard
npm ci
py -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm run import:all
```

Dacă Saga nu e în `C:\SAGA C.3.0`, întâi spune-i aplicației unde e, apoi deschide un PowerShell nou:

```powershell
setx SAGA_DIR "D:\SAGA C.3.0"
setx FIREBIRD_DIR "C:\Program Files\Firebird\Firebird30_Saga"
```

### Pornire

Dublu-click pe **`Porneste Saga Dashboard.cmd`**: pornește serverul în fundal (dacă nu rulează deja) și deschide browserul.
Importul de noapte, opțional: `powershell -ExecutionPolicy Bypass -File .\scripts\schedule-nightly-import.ps1`.

În varianta manuală nu există actualizare automată: pentru o versiune nouă, descarcă din nou ZIP-ul,
dezarhivează peste folder (`data-private` și `.venv` rămân) și rulează din nou `npm ci`.
