from studia_parse import is_supported


def test_pdf_and_pptx_supported():
    assert is_supported("pdf")
    assert is_supported("pptx")


def test_unknown_kind_rejected():
    assert not is_supported("exe")
