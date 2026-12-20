class Adhere < Formula
  desc "Lint repositories and agent transcripts against plain-language rules"
  homepage "https://github.com/darkmatter/adhere"
  version "0.27.0"
  license "MIT"

  release_url = "https://github.com/darkmatter/adhere/releases/download/v#{version}"

  on_macos do
    on_arm do
      url "#{release_url}/adhere-Darwin-arm64", using: :nounzip
      sha256 "27a94a112cf352363d4a5f6a419eb050ad1a9960cad00525129b5d5a84fa07fe"
    end
    on_intel do
      url "#{release_url}/adhere-Darwin-x86_64", using: :nounzip
      sha256 "7a3a62e729526f5295cd6036bca4a832b047874cd894535e1ca22b9b2983623c"
    end
  end

  on_linux do
    on_arm do
      url "#{release_url}/adhere-Linux-aarch64", using: :nounzip
      sha256 "8b95d3c167a47613f09be748c708569a5533125365d69a306300bc7b3aad19a3"
    end
    on_intel do
      url "#{release_url}/adhere-Linux-x86_64", using: :nounzip
      sha256 "74da5d739cee4edbd017778a036aeeffd22ce0d0732535ea07825870ea664c87"
    end
  end

  resource "LICENSE" do
    url "#{release_url}/LICENSE", using: :nounzip
    sha256 "7672df636f15a86d8650d605dc7d052dffafce81245b2f85895690f0adc28ffe"
  end

  resource "THIRD_PARTY_NOTICES.txt" do
    url "#{release_url}/THIRD_PARTY_NOTICES.txt", using: :nounzip
    sha256 "a2e2893603b924bee5f52f22c9c41043935053e2140ac1eb24e1defead67f3c1"
  end

  def install
    bin.install File.basename(stable.url) => "adhere"
    (bin/"adhere").chmod 0o555
    doc.install resource("LICENSE"), resource("THIRD_PARTY_NOTICES.txt")
  end

  test do
    assert_equal "adhere v#{version}", shell_output("#{bin}/adhere --version").strip
  end
end
