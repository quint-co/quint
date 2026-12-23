// -*- mode: Bluespec; -*-
// Each `pure val` compares applications of built-ins with the values that Quint gives them.
// The tests of the TLA+ emitter check `allHold` with Quint's evaluator and with a model checker.
module builtins {
  type Option[a] = Some(a) | None
  type Shape = Circle(int) | Square({ side: int }) | Point
  type Account = { owner: str, balance: int }

  pure def area(s: Shape): int = match s {
    | Circle(r) => 3 * r * r
    | Square(sq) => sq.side * sq.side
    | Point => 0
  }
  pure def orElse(o: Option[a], default: a): a = match o {
    | Some(v) => v
    | _ => default
  }
  pure def twice(f: a => a, x: a): a = f(f(x))
  pure def inc(x: int): int = x + 1
  pure def isEven(x: int): bool = x % 2 == 0
  pure def increment = inc
  pure def sumOf(s: Set[int]): int = s.fold(0, (acc, x) => acc + x)

  pure val booleans = and {
    not(false),
    true iff true,
    not(true iff false),
    false implies false,
    not(true implies false),
    true and true,
    false or true,
    and { true, 1 == 1 },
    or { false, 1 != 2 },
    Bool == Set(false, true),
    if (1 < 2) true else false,
  }

  pure val integers = and {
    2 + 3 == 5,
    2 - 3 == -1,
    2 * 3 == 6,
    7 / 2 == 3,
    7 % 3 == 1,
    2^10 == 1024,
    3^0 == 1,
    -(2 + 3) == -5,
    2 - -3 == 5,
    1 < 2 and 2 <= 2 and 3 > 2 and 3 >= 3,
    2 + 3 * 4 == 14,
    (2 + 3) * 4 == 20,
    10 - 3 - 2 == 5,
    10 - (3 - 2) == 9,
    1.to(3) == Set(1, 2, 3),
    3.to(1) == Set(),
    Nat.contains(0) and not(Nat.contains(-1)),
    Int.contains(-1),
    1.to(3).subseteq(Nat),
  }

  pure val sets = and {
    Set(1, 2, 2) == Set(2, 1),
    Set() == Set(1).exclude(Set(1)),
    Set(1, 2).contains(1) and not(Set(1, 2).contains(3)),
    1.in(Set(1, 2)),
    Set(1, 2).union(Set(2, 3)) == Set(1, 2, 3),
    Set(1, 2).intersect(Set(2, 3)) == Set(2),
    Set(1, 2).exclude(Set(2, 3)) == Set(1),
    Set(1).subseteq(Set(1, 2)) and not(Set(3).subseteq(Set(1, 2))),
    Set(1, 2, 3).filter(x => x > 1) == Set(2, 3),
    Set(1, 2, 3).filter(isEven) == Set(2),
    Set(1, 2, 3).map(x => x * 2) == Set(2, 4, 6),
    Set(1, 2, 3).map(inc) == Set(2, 3, 4),
    Set(1, 2, 3).exists(x => x == 2) and not(Set(1, 2, 3).exists(x => x == 4)),
    Set(2, 4).forall(isEven) and not(Set(1, 2).forall(isEven)),
    Set().forall(x => x == 1) and not(Set().exists(x => x == 1)),
    Set(1, 2, 3).fold(0, (acc, x) => acc + x) == 6,
    Set().fold(7, (acc, x) => acc + x) == 7,
    sumOf(Set(4, 5)) == 9,
    Set(1, 2).powerset() == Set(Set(), Set(1), Set(2), Set(1, 2)),
    Set(Set(1, 2), Set(2, 3), Set()).flatten() == Set(1, 2, 3),
    Set(1, 2, 3).size() == 3 and Set().size() == 0,
    Set(1, 2).isFinite(),
    Set(5).getOnlyElement() == 5,
    Set(1, 2).allListsUpTo(1) == Set([], [1], [2]),
    Set(1).allListsUpTo(2) == Set([], [1], [1, 1]),
    Set(1, 2).allListsUpTo(0) == Set([]),
    tuples(Set(1, 2), Set("a")) == Set((1, "a"), (2, "a")),
    tuples(Set(1), Set(2), Set(3, 4)) == Set((1, 2, 3), (1, 2, 4)),
    tuples(Set(1, 2), Set(3, 4)).filter(((a, b)) => a + b == 5) == Set((1, 4), (2, 3)),
    tuples(Set(1, 2), Set(3)).map(((a, _)) => a) == Set(1, 2),
  }

  pure val lists = and {
    [1, 2, 3] == List(1, 2, 3),
    [] == [1].tail(),
    [1, 2].append(3) == [1, 2, 3],
    [1, 2].concat([3, 4]) == [1, 2, 3, 4],
    [1, 2, 3].head() == 1,
    [1, 2, 3].tail() == [2, 3],
    [1, 2, 3].length() == 3 and [].length() == 0,
    [10, 20, 30].nth(0) == 10 and [10, 20, 30][2] == 30,
    [10, 20, 30].nth(3 - 2) == 20,
    [10, 20, 30].indices() == Set(0, 1, 2) and [].indices() == Set(),
    [10, 20, 30].replaceAt(0, 5) == [5, 20, 30],
    [10, 20, 30].replaceAt(2, 5) == [10, 20, 5],
    [1, 2, 3, 4, 5].slice(1, 3) == [2, 3],
    [1, 2, 3].slice(0, 3) == [1, 2, 3],
    [1, 2, 3].slice(2, 2) == [] and [1, 2, 3].slice(3, 3) == [],
    range(1, 3) == [1, 2],
    range(0, 4) == [0, 1, 2, 3],
    range(-2, 1) == [-2, -1, 0],
    range(3, 3) == [],
    [1, 2, 3, 4].select(isEven) == [2, 4],
    [3, 1, 2].select(x => x > 1) == [3, 2],
    [1, 2, 3].foldl(0, (acc, x) => acc * 10 + x) == 123,
    [1, 2, 3].foldl([], (acc, x) => [x].concat(acc)) == [3, 2, 1],
    [].foldl(7, (acc, x) => acc + x) == 7,
    [1, 2, 3].foldr(0, (x, acc) => acc * 10 + x) == 321,
    [1, 2, 3].foldr([], (x, acc) => acc.append(x)) == [3, 2, 1],
    [].foldr(7, (x, acc) => acc + x) == 7,
    [1, 2].in(Set([1, 2], [3])),
  }

  pure val maps = and {
    Map(1 -> "a", 2 -> "b").get(2) == "b",
    Map(1 -> "a", 2 -> "b").keys() == Set(1, 2),
    Map().keys() == Set(),
    Map(1 -> 2) == Set(1).mapBy(k => k + 1),
    Set(1, 2).mapBy(inc) == Map(1 -> 2, 2 -> 3),
    Set((1, "a"), (2, "b")).setToMap() == Map(1 -> "a", 2 -> "b"),
    Set().setToMap() == Map(),
    Map(1 -> 2).set(1, 3) == Map(1 -> 3),
    Map(1 -> 2, 2 -> 5).setBy(1, old => old + 10) == Map(1 -> 12, 2 -> 5),
    Map(1 -> 2).setBy(1, inc) == Map(1 -> 3),
    Map(1 -> 2).put(1, 3) == Map(1 -> 3),
    Map(1 -> 2).put(2, 3) == Map(1 -> 2, 2 -> 3),
    Map().put("k", 1) == Map("k" -> 1),
    Set(1, 2).setOfMaps(Set(true)) == Set(Map(1 -> true, 2 -> true)),
    Set(1, 2).setOfMaps(Set(0, 1)).size() == 4,
    Set().setOfMaps(Set(1)) == Set(Map()),
    Map((1, 2) -> Set(3)).get((1, 2)) == Set(3),
    Map("a" -> Map("b" -> 1)).get("a").get("b") == 1,
  }

  pure val recordsAndTuples = and {
    { owner: "ana", balance: 3 }.balance == 3,
    { owner: "ana", balance: 3 }.with("balance", 4) == { owner: "ana", balance: 4 },
    { ...{ owner: "ana", balance: 3 }, owner: "bo" } == { owner: "bo", balance: 3 },
    { owner: "ana", balance: 3 }.fieldNames() == Set("owner", "balance"),
    { owner: "ana", balance: 3 } != { owner: "ana", balance: 4 },
    (1, "a")._1 == 1 and (1, "a")._2 == "a",
    (1, (2, 3))._2._1 == 2,
    (1, "a", true) == (1, "a", true),
    Set({ owner: "ana", balance: 3 }).map(a => a.owner) == Set("ana"),
    "a" != "b" and "quo\\te" == "quo\\te",
  }

  pure val sumTypes = and {
    area(Circle(2)) == 12,
    area(Square({ side: 3 })) == 9,
    area(Point) == 0,
    Some(1) != None,
    Some(1) == Some(1) and Some(1) != Some(2),
    orElse(Some(4), 0) == 4,
    orElse(None, 0) == 0,
    Set(Some(1), None, Some(1)).size() == 2,
    Set(1, 2).map(Some) == Set(Some(1), Some(2)),
    match Some(Some(3)) {
      | Some(inner) => match inner {
        | Some(x) => x == 3
        | None => false
      }
      | None => false
    },
    variant("Circle", 2) == Circle(2),
  }

  pure val operators = and {
    twice(inc, 1) == 3,
    twice(x => x * 3, 2) == 18,
    twice(increment, 1) == 3,
    increment(1) == 2,
    twice(l => l.append(0), []) == [0, 0],
    {
      pure val base = 10
      pure def addBase(x) = x + base
      addBase(1) + twice(addBase, 0) == 31
    },
    {
      val x = 1
      val y = { val x = 2 x + 1 }
      x + y == 4
    },
  }

  pure val allHold = and { booleans, integers, sets, lists, maps, recordsAndTuples, sumTypes, operators }

  // Quint's evaluator supports neither `chooseSome` nor a built-in as a value, so only a model checker checks these
  pure val checkerOnly = and {
    Set(5).chooseSome() == 5,
    Set(1, 2).contains(Set(1, 2).chooseSome()),
    [1, 2].in(Set(1, 2).allLists()) and not([3].in(Set(1, 2).allLists())),
    Set(1, 2).map(iuminus) == Set(-1, -2),
    Set(1, 2, 3).fold(10, isub) == 4,
    [1, 2, 3].foldl(0, iadd) == 6,
    [[1], [2, 3]].foldl([], concat) == [1, 2, 3],
  }

  var round: int
  action init = round' = 0
  action step = round' = (round + 1) % 3
}
