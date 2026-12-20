class Adhere < Formula
  desc "Lint repositories and agent transcripts against plain-language rules"
  homepage "https://github.com/darkmatter/adhere"
  version "0.26.0"
  license "MIT"

  release_url = "https://github.com/darkmatter/adhere/releases/download/v#{version}"

  on_macos do
    on_arm do
      url "#{release_url}/adhere-Darwin-arm64", using: :nounzip
      sha256 "ea8ebc5c53a2347c5b251e77fa6ea6349b6d938e4e4612f7239990a4e3195b8f"
    end
    on_intel do
      url "#{release_url}/adhere-Darwin-x86_64", using: :nounzip
      sha256 "1539ca121d68bf51602ff9846c5336a1184d8c332cd5485e69628724f9c304d9"
    end
  end

  on_linux do
    on_arm do
      url "#{release_url}/adhere-Linux-aarch64", using: :nounzip
      sha256 "652baa1ac36a4b8f3ba972ce140ec4908e357aab3403122fd4aef1a2079c9907"
    end
    on_intel do
      url "#{release_url}/adhere-Linux-x86_64", using: :nounzip
      sha256 "25870b0ad8f44b87e06dd9071a21ceebbb887225efdb02dc9fcff9692af032b6"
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
