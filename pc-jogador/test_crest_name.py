import unittest
from crest_name import candidate


class CrestTextTests(unittest.TestCase):
    def test_names(self):
        for text in ("LOS HERMANOS FC","LOSHERMANOSFC","Los Hermanos F.C."):
            self.assertEqual(candidate(text)[0],"Los Hermanos")
        self.assertEqual(candidate("SÃO JOSÉ FC")[0],"São José")

    def test_no_club(self):
        for label in ("2020","L.H.","FC","FUTEBOL CLUBE","DESDE 1995","@time","www.clube.com","123456789"):
            self.assertIsNone(candidate(label), label)


if __name__ == "__main__":
    unittest.main()
