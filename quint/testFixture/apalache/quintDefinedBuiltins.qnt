// Built-ins that Apalache does not implement, which `quint verify` replaces with Quint definitions (#1568).
// `quint run` checks the same invariants with the simulator's built-ins.
module lists {
  const MAX_LENGTH: int

  pure val upToMax = Set(1, 2).allListsUpTo(MAX_LENGTH)
  pure val only = upToMax.filter(l => l.length() == MAX_LENGTH and l.foldl(true, (b, e) => b and e == 1)).getOnlyElement()
  pure val reversed = only.foldr([], (e, acc) => acc.append(e))
}

module quintDefinedBuiltins {
  import lists(MAX_LENGTH = 2).*

  pure val empty: Set[int] = Set(1).exclude(Set(1))

  // Top-level names that the Quint definitions of the built-ins also use for parameters, like `s`
  // and `init`. TLA+ forbids shadowing, so `quint verify` renames the parameters.
  pure val maxLength = 1
  pure val x = 2
  pure val l = 3
  pure val e = 4
  pure val acc = 5
  pure val op = 6
  pure val msg = 7
  pure val value = 8

  var s: List[int]

  action init = s' = []

  action step = all {
    nondet l = Set(1, 2, 3).allListsUpTo(3).oneOf()
    s' = q::debug("s:", l),
  }

  // #1840
  val inLists = s.in(Set(1, 2, 3).allListsUpTo(3))

  val inInstance = and {
    upToMax == Set([], [1], [2], [1, 1], [1, 2], [2, 1], [2, 2]),
    only == [1, 1],
    reversed == [1, 1],
  }

  val allListsUpToAgrees = and {
    Set(1, 2).allListsUpTo(-1) == Set([]),
    Set(1, 2).allListsUpTo(0) == Set([]),
    empty.allListsUpTo(2) == Set([]),
    Set(1).allListsUpTo(2) == Set([], [1], [1, 1]),
    Set(1, 2).allListsUpTo(1) == Set([], [1], [2]),
  }

  val getOnlyElementAgrees = and {
    Set(5).getOnlyElement() == 5,
    Set(Set(1, 2)).getOnlyElement() == Set(1, 2),
    Set(1, 2, 3).filter(x => x > 2).getOnlyElement() == 3,
  }

  // Not part of `agree`: the simulator does not implement `getOnlyElement` passed by name
  val byNameAgrees = Set(Set(1), Set(2)).map(getOnlyElement) == Set(1, 2)

  val foldrAgrees = and {
    [].foldr(7, (e, acc) => e + acc) == 7,
    [1].foldr(7, (e, acc) => e - acc) == -6,
    [1, 2, 3].foldr(0, (e, acc) => e - acc) == 2,
    [1, 2, 3].foldr([], (e, acc) => acc.append(e)) == [3, 2, 1],
  }

  // Violated: `foldr` folds from the right, so this is [3, 2, 1]
  val foldrIsFoldl = [1, 2, 3].foldr([], (e, acc) => acc.append(e)) == [1, 2, 3]

  val debugAgrees = q::debug("value:", s.length()) == s.length()

  val namesAgree = maxLength + x + l + e + acc + op + msg + value == 36

  val agree = and {
    inLists,
    inInstance,
    allListsUpToAgrees,
    getOnlyElementAgrees,
    foldrAgrees,
    debugAgrees,
    namesAgree,
  }
}
