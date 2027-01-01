# Lista kontrolna wydania i wycofania

## Przed aktualizacją

- Ustal, która wersja aplikacji jest rzeczywiście używana. Zapisz w prywatnym rejestrze wydań aktualny commit Git, wersję wdrożenia i datę; nie kopiuj do repozytorium danych ani sekretów użytkownika.
- Rozpocznij od aktualnego `origin/main` na osobnej gałęzi `upgrade/<temat>` lub `zygi/<temat>`. Nie zmieniaj bezpośrednio `main`.
- Testuj lokalnie, na syntetycznych danych w oddzielnym profilu. Nigdy nie łącz wersji testowej z produkcyjną bazą lub rzeczywistymi urządzeniami.
- Zatwierdź kod w gałęzi i wypchnij ją. Utwórz pull request do `main`. W zakładce Actions sprawdź **Testy aplikacji**: zielony wynik dla aktualnego SHA i testów PR (po aktualizacji gałęzi powtórz sprawdzenie).
- Sprawdź różnice w kodzie i testach; brak nieoczekiwanych zmian, sekretów, produkcyjnych danych, modyfikacji konfiguracji wdrożenia ani migracji bez odrębnej procedury.
- Po testach automatycznych sprawdź podstawowe funkcje ręcznie w wersji testowej na telefonie i komputerze. Potwierdź zgodność danych istniejących użytkowników, trybu offline i kopii zapasowej, jeśli aplikacja je obsługuje.
- Uzyskaj zgodę na publikację, jeśli wymagana. Dopiero wtedy scal sprawdzony PR; nie scalaj po niezaliczonych lub nieuruchomionych testach. Aktualizacja kodu po ostatnim zielonym wyniku oznacza konieczność ponownej weryfikacji.

To procedura organizacyjna wydawania. Workflow GitHub Actions uruchamia testy, ale nie wdraża produkcji; nie zmienia ochrony gałęzi i sam nie może zablokować bezpośredniego pushu ani zastąpić kontroli przed scaleniem.

## Specyfika Kotłowni

- Ten proces dotyczy wersji repozytorium GitHub Pages, nie oddzielnej witryny Sites.
- Przed aktualizacją zachowaj prywatny eksport XLSX/kopię konta zgodnie z dostępną funkcją; nie importuj jej na produkcji bez potrzeby.
- W testowej wersji sprawdź zakładki, dostawy, zasyp i korektę, historię/odczyty, wykresy oraz zachowanie po ponownym otwarciu aplikacji. Integrację z Gniazdkiem testuj na danych syntetycznych i nie podłączaj prawdziwego panelu do testów.

## Publikacja GitHub Pages

- Przed scaleniem sprawdź źródło Pages (produkcyjna gałąź i folder); jeśli publikuje z `main`, scalenie uruchamia istniejące wdrożenie.
- Zachowaj dokładną wersję ostatniego sprawnego wdrożenia. Sprawdź, czy wdrożenie Pages nowej wersji zakończyło się pomyślnie, a wyświetlany kod odpowiada zatwierdzonemu commitowi.
- Po publikacji wykonaj bezpieczne sprawdzenie w rzeczywistej aplikacji: ładowanie, odczyt danych i widok telefonu/komputera. Nie wprowadzaj fikcyjnych rekordów na koncie produkcyjnym.

## Wycofanie

1. Ustal, czy regresja jest w aktualizacji kodu, w danych, czy w cache; nie usuwaj danych i nie czyść pamięci aplikacji jako pierwszego kroku.
2. Ustal dokładny commit lub zestaw commitów wprowadzających regresję. Na nowej gałęzi `rollback/<temat>` od aktualnego main wykonaj kontrolowany `git revert <SHA>` (dla merge commitu tylko po sprawdzeniu właściwego rodzica, np. `git revert -m 1 <SHA-merge>`). Przy konflikcie zatrzymaj się i przejrzyj zmiany; nie resetuj gałęzi ani nie używaj force-push.
3. Uruchom testy i sprawdź PR przed publikacją. Revert nie usuwa nowszych niezależnych zmian; zweryfikuj, że aktualny format danych nadal jest zgodny z cofniętym kodem.
4. Po zgodzie scal revert, potwierdź zakończenie publikacji Pages oraz działanie poprzedniej funkcjonalności. Sprawdź zwykłe odświeżenie aplikacji (w razie PWA także aktualizację service workera) bez czyszczenia storage i bez ponownego importowania starych danych.

Cofnięcie plików Git nie cofa ani nie odzyskuje danych użytkownika. Jeśli nowszy format danych nie jest zgodny ze starym kodem, wybierz poprawkę zgodną wstecz zamiast rollbacku. Przywracanie danych to osobna, świadoma operacja.
