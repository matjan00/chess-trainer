# Openings "road": summary for you (18 Dec 2026)

**Status: built and tested on your computer only. NOT live yet.** It goes live only when you say so: then I push it (or you double-click publish.bat).

## What changed

**1. One road per opening.** Jobava (38 stops), Caro-Kann (33) and Slav (42). Each stop is one line, in the exact order you learn them:
branch 1 line 1, branch 1 line 2, ... then branch 2. The most common branch comes first. The full order is in `road/reports/road_order.txt`.
- On the Openings page each opening has a card: "Stop 4 of 38", a mini road (done · now · next 2) and one button.
- On the opening's page, the **Road** tab shows the whole road. Branches are signs on the road ("Branch 2 of 12 · #6–#7"). Each stop is:
  - ✓ **done** (with its next review date),
  - **You are here** with a big **Learn** button (only ever one), or
  - 🔒 **locked**, and it says why and when: "Opens when #3 is right in tomorrow's review (Fri 18 Dec)" or "Opens after #4".
- Finished branches fold into one row so the road stays short. "Show my stop" jumps to where you are.

**2. One unlock rule.** The next stop opens when you learned the previous line **and got it right in a review on a later day**.
- Learn today → review tomorrow → right? The next stop opens straight away. Wrong? It says when the next try is.
- Once a stop is open it stays open, even if you miss a move later.
- The old rules ("do today's reviews first", "3 times in a row", "Learn anyway") are gone.
- The order is frozen the first time you learn a line, so new games never reshuffle your road.

**3. Easier learning.** When you press Learn:
1. **The plan:** the idea of the line in 2-3 sentences, the final position on the board, and "You will learn N new moves".
2. **Walk-through** with arrows and notes (as before).
3. **Repeat 3 times right away:** with hints (the arrow appears after 2 seconds), then a hint only after a mistake, then on your own. The 3rd time must be clean, or it repeats (at most 2 more tries).
4. First review: tomorrow.

**4. "Know the idea" lines** are not on the road any more. They are in the **Ideas** tab, with a Study button.

**5. Fresh start** for openings, as you chose. Your old opening progress is not deleted, just not used. Your daily streak carries on.

**6. Today tab unchanged.** It still does reviews only. New lines are learned from the road.

## How it was checked
- **Separate review agent** read all the code looking for bugs. It found 2 serious ones, both fixed:
  - your first review could ask a move inside a line you hadn't learned yet;
  - the Move tree still let you learn locked lines.
  It also found 3 smaller ones (speed, clock-change day, Today naming the wrong line), all fixed.
- **Separate browser test agent** used the real app in a browser, with real clicks on the board and pretend dates. It checked:
  - learn #1, then next day right → #2 opens;
  - next day one wrong → stays locked with the date, right the day after → opens;
  - after a reload it stays open;
  - every tab opens without errors;
  - phone-size screens.
  Every check passed, twice (before and after the fixes).
- Automatic tests: 289 checks pass. The 1 failure is an old date test that was already failing before.

Screenshots: `road/screens/` (phone home, Caro road, plan screen, repeat, finish card, locked after a wrong review, Ideas tab).

## Small things left (not fixed)
- After "Review finished", tapping the Openings tab keeps the finished card until you press "Stop for today". This was already the case before.
- Rare: if you learn the same line on phone and laptop before they sync, the later learn date wins.

## To make it live
Tell me "publish the road" (I push it, like the other updates), or double-click publish.bat.
